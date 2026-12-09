"""Record local Admidio reference executions without using a model API."""

import argparse
import asyncio
import csv
import hashlib
import io
import json
import os
import re
import shutil
from collections import Counter
from datetime import datetime, timedelta
from pathlib import Path
from urllib.parse import urlsplit
from zoneinfo import ZoneInfo

from metadata import CASES
from playwright.async_api import async_playwright, expect

ROOT = Path(
    os.environ.get("WAATA_BENCHMARK_ROOT", str(Path(__file__).resolve().parents[2]))
)
ENV_FILE = Path(os.environ.get("WAATA_BENCHMARK_ENV", str(ROOT / ".env")))
ORIGIN = "http://127.0.0.1:8081"
CONTACTS = "/modules/contacts/contacts.php"
ROLES = "/modules/groups-roles/groups_roles.php"
EVENTS = "/modules/events/events.php"
FILES = "/modules/documents-files.php"
LOGIN = "/system/login.php"
COMMIT = "4484b50396e290900bc25bf953a4eb5040c7646b"
UNCOUNTED = {"observe", "verify", "wait_for"}
NOW = datetime.now(ZoneInfo("Asia/Shanghai"))
STAMP = NOW.strftime("%Y%m%d-%H%M%S-%f")
DATE = (NOW + timedelta(days=7)).strftime("%Y-%m-%d")
RUN = ROOT / ".local/benchmark-runs/admidio" / STAMP
ENV = {}
SECRETS = []


def safe(value):
    text = str(value)
    for secret in sorted(SECRETS, key=len, reverse=True):
        text = text.replace(secret, "[credential redacted]")
    return text


def save(path, data):
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(json.dumps(data, indent=2, ensure_ascii=True) + "\n")


class Recorder:
    def __init__(self, page, case_id, phase="case"):
        self.page = page
        self.case_id = case_id
        self.phase = phase
        self.trace = []
        self.owned = []
        self.attempts = []
        self.dir = RUN / case_id / phase
        self.dir.mkdir(parents=True, exist_ok=True)

    async def step(self, action, target, params, operation, summary, check=None):
        if self.phase == "case" and action not in UNCOUNTED:
            assert sum(s["action"] not in UNCOUNTED for s in self.trace) < 35, (
                "Interaction budget reached"
            )
        self.attempts.append(
            {"action": action, "target": target, "params": params, "status": "started"}
        )
        save(self.dir / "attempts.json", self.attempts)
        if operation:
            await operation()
        await self.page.wait_for_load_state("networkidle")
        if check:
            await check()
        assert urlsplit(self.page.url).netloc == urlsplit(ORIGIN).netloc
        n = len(self.trace) + 1
        image = f"step-{n:02}.png"
        masks = self.masks()
        await self.page.screenshot(
            path=str(self.dir / image),
            full_page=True,
            mask=masks,
            animations="disabled",
            timeout=15000,
        )
        snapshot = safe(await self.page.locator("body").aria_snapshot())
        (self.dir / f"step-{n:02}.txt").write_text(snapshot)
        parts = urlsplit(self.page.url)
        # Preserve functional query parameters; replace per-run UUIDs in evidence paths.
        route = re.sub(
            r"[0-9a-f]{8}-[0-9a-f-]{27,}",
            "<uuid>",
            parts.path + ("?" + parts.query if parts.query else ""),
        )
        self.trace.append(
            {
                "step": n,
                "action": action,
                "target": target,
                "params": params,
                "observation": {
                    "url_path": route,
                    "summary": summary,
                    "screenshot_ref": f"{self.case_id}/{image}"
                    if self.phase == "case"
                    else f"{self.case_id}/{self.phase}/{image}",
                },
            }
        )
        save(self.dir / "trace.json", self.trace)
        self.attempts[-1]["status"] = "completed"
        save(self.dir / "attempts.json", self.attempts)

    async def goto(self, path, summary):
        path = path.removeprefix(ORIGIN)
        assert path.startswith("/") and not path.startswith("//")
        await self.step(
            "navigate",
            re.sub(r"[0-9a-f]{8}-[0-9a-f-]{27,}", "<uuid>", path),
            {},
            lambda: self.page.goto(ORIGIN + path),
            summary,
        )

    async def click(self, target, locator, summary, check=None):
        await self.step("click", target, {}, locator.click, summary, check)

    async def fill(self, target, locator, value, secret_ref=None):
        editable = await locator.get_attribute("contenteditable") == "true"
        await self.step(
            "fill",
            target,
            {"secret_ref": secret_ref} if secret_ref else {"value": value},
            lambda: locator.fill(value),
            "The credential field is populated and redacted."
            if secret_ref
            else f"{target} contains '{value}'.",
            lambda: expect(locator).to_have_text(value)
            if editable
            else expect(locator).to_have_value(value),
        )

    async def select(self, target, locator, label):
        await self.step(
            "select_option",
            target,
            {"value": label},
            lambda: locator.select_option(label=label),
            f"{target} is set to '{label}'.",
        )

    async def verify(self, target, checkpoint, check, summary, matched=True):
        await self.step(
            "verify",
            target,
            {"checkpoint": checkpoint, "matched": matched},
            None,
            summary,
            check,
        )

    async def login(self, role):
        ref = "admidio_" + role.lower()
        await self.goto(LOGIN, "The English Sign in form shows Username and Password.")
        await self.fill(
            "Username",
            self.page.locator("#usr_login_name"),
            ENV[f"ADMIDIO_WAATA_{role}_USERNAME"],
            ref + "_login_ref",
        )
        await self.fill(
            "Password",
            self.page.locator("#usr_password"),
            ENV[f"ADMIDIO_WAATA_{role}_PASSWORD"],
            ref + "_pass_ref",
        )
        await self.click(
            "Sign in",
            self.page.locator("#adm_button_login"),
            "The signed-in Overview page opens.",
            lambda: expect(self.page).to_have_url(re.compile("modules/overview.php")),
        )

    async def reload(self):
        await self.step(
            "reload",
            "current_page",
            {},
            self.page.reload,
            "The page has reloaded from the server.",
        )

    def masks(self):
        return [self.page.locator('input[type="password"],#usr_login_name')] + [
            self.page.get_by_text(value, exact=True)
            for key, value in ENV.items()
            if "USERNAME" in key and value
        ]

    def claim(self, kind, name):
        assert name.startswith("ADM-"), (
            "Only case-owned synthetic fixtures may be reserved"
        )
        if (kind, name) not in self.owned:
            self.owned.append((kind, name))
            save(RUN / self.case_id / "owned.json", self.owned)


async def text_contains(page, text):
    await expect(page.locator("#adm_content")).to_contain_text(text)


def link(page, text):
    return page.get_by_role("link", name=re.compile(re.escape(text) + "$"))


def button(page, text):
    return page.get_by_role("button", name=re.compile(re.escape(text) + "$"))


def role_card(page, name):
    return page.locator(".card").filter(
        has=page.get_by_role("heading", name=name, exact=True)
    )


async def role_create(r, name, category="WAATA Training"):
    p = r.page
    await r.goto(ROLES, "The active Groups & roles list is visible.")
    assert await p.get_by_role("heading", name=name, exact=True).count() == 0, (
        "Role fixture collision"
    )
    r.claim("role", name)
    await r.click("Create role", link(p, "Create role"), "The Create role form opens.")
    await r.fill("Name", p.locator("#rol_name"), name)
    await r.select("Category", p.locator("#rol_cat_id"), category)
    await r.click(
        "Save",
        button(p, "Save"),
        f"The active role list contains '{name}'.",
        lambda: expect(p.get_by_role("heading", name=name, exact=True)).to_be_visible(),
    )
    return (
        await role_card(p, name)
        .get_by_role("link", name="Edit role", exact=True)
        .get_attribute("href")
    )


async def contact_create(r, surname, city=None):
    p = r.page
    await r.goto(CONTACTS, "The Contacts table and Create contact action are visible.")
    await r.fill("Search:", p.get_by_role("searchbox"), surname)
    await expect(p.locator("#adm_content")).to_contain_text("No matching records found")
    r.claim("contact", surname)
    await r.click(
        "Create contact",
        link(p, "Create contact"),
        "The Create contact name dialog opens.",
    )
    await r.fill("Surname", p.locator("#lastname"), surname)
    await r.fill("First name", p.locator("#firstname"), "Avery")
    await r.click(
        "Create contact dialog submit",
        button(p, "Create contact"),
        "The unique fixture name is submitted for contact matching.",
        lambda: expect(
            p.locator("#CITY").or_(
                p.get_by_text(re.compile("^Contacts with a similar name as"))
            )
        ).to_be_visible(),
    )
    if await p.locator("#CITY").count() == 0:
        await expect(p.locator(".modal.show")).to_contain_text(
            "Contacts with a similar name"
        )
        await r.click(
            "Create distinct fixture contact",
            button(p, "Create contact"),
            "The distinct synthetic contact profile form opens despite a similar first name.",
            lambda: expect(p.locator("#CITY")).to_be_visible(),
        )
    if city:
        await r.fill("City", p.locator("#CITY"), city)
    await r.click(
        "Save",
        button(p, "Save"),
        "The new contact is saved and its role-assignment view opens.",
        lambda: expect(
            p.get_by_role(
                "heading", name="Role assignment for Avery " + surname, exact=True
            )
        ).to_be_visible(),
    )
    await r.goto(CONTACTS, "The Contacts table opens after saving the contact.")
    await r.fill("Search:", p.get_by_role("searchbox"), surname)
    await expect(p.get_by_role("link", name=surname, exact=True)).to_have_count(1)
    href = await p.get_by_role("link", name=surname, exact=True).get_attribute("href")
    return href


async def contact_remove(r, surname):
    assert surname.startswith("ADM-")
    p = r.page
    await r.goto(
        CONTACTS, "Contacts opens to remove only the case-owned synthetic contact."
    )
    await r.fill("Search:", p.get_by_role("searchbox"), surname)
    row = p.get_by_role("row").filter(
        has=p.get_by_role("link", name=surname, exact=True)
    )
    await r.click(
        "Remove contact for " + surname,
        row.get_by_role("link", name="Remove contact", exact=True),
        "The Remove contact confirmation opens for the case-owned contact.",
        lambda: expect(p.locator(".modal.show")).to_be_visible(),
    )
    await r.click(
        "Delete",
        button(p, "Delete"),
        "The application reports Data has been deleted.",
        lambda: expect(
            p.get_by_text("Data has been deleted.", exact=False)
        ).to_be_visible(),
    )
    await r.goto(CONTACTS, "Contacts reloads after deleting the case-owned contact.")
    await r.fill("Search:", p.get_by_role("searchbox"), surname)
    await r.verify(
        "Case-owned contact reset",
        "No matching contact remains.",
        lambda: expect(p.get_by_role("link", name=surname, exact=True)).to_have_count(
            0
        ),
        "No matching case-owned contact remains.",
    )


async def role_remove(r, name):
    assert name.startswith("ADM-")
    p = r.page
    await r.goto(ROLES, "The active role list opens for case-owned role cleanup.")
    await r.click(
        "Delete role for " + name,
        role_card(p, name).get_by_role("link", name="Delete role", exact=True),
        "The Delete role confirmation opens.",
        lambda: expect(p.locator(".modal.show")).to_be_visible(),
    )
    await r.click(
        "Yes",
        p.locator(".modal.show").get_by_text("Yes", exact=True),
        "Deletion of the case-owned role is confirmed.",
        lambda: expect(p.locator(".modal.show")).to_have_count(0),
    )
    await r.goto(ROLES, "The active role list reloads after cleanup.")
    await r.verify(
        "Role reset",
        "The case-owned role is absent.",
        lambda: expect(p.get_by_role("heading", name=name, exact=True)).to_have_count(
            0
        ),
        "The case-owned role is absent from the active list.",
    )


async def basic_role(r, data):
    await role_create(r, "ADM-B01 Volunteer Crew")
    await r.select("Category", r.page.locator("#cat_uuid"), "WAATA Training")
    await r.verify(
        "Active role",
        "Exactly one active role exists in WAATA Training.",
        lambda: expect(
            r.page.get_by_role("heading", name="ADM-B01 Volunteer Crew", exact=True)
        ).to_have_count(1),
        "One ADM-B01 Volunteer Crew role is shown in WAATA Training.",
    )
    return (
        "The active list contains exactly one ADM-B01 Volunteer Crew in WAATA Training."
    )


async def basic_empty(r, data):
    p = r.page
    await r.goto(CONTACTS, "The Contacts table opens.")
    await r.fill("Search:", p.get_by_role("searchbox"), "ADM-B03 Absent")
    await r.verify(
        "Empty contact results",
        "The absent name returns zero matching records.",
        lambda: text_contains(p, "No matching records found"),
        "Contacts reports No matching records found.",
    )
    return "Searching for ADM-B03 Absent returns No matching records found."


async def basic_required(r, data):
    p = r.page
    await r.goto(ROLES, "The active Groups & roles list opens.")
    await r.click(
        "Create role",
        link(p, "Create role"),
        "The role form opens.",
        lambda: expect(p.locator("#rol_name")).to_be_visible(),
    )
    await r.fill("Description", p.locator("#rol_description"), "ADM-B04 Missing Name")
    await r.click(
        "Save",
        button(p, "Save"),
        "The empty Name field prevents the role form from being submitted.",
    )
    await r.verify(
        "Required Name",
        "The Name field is invalid and the create form stays open.",
        lambda: expect(p.locator("#rol_name:invalid")).to_be_visible(),
        "Name is required and invalid; the unsaved form remains visible.",
    )
    await r.goto(ROLES, "The active role list opens again.")
    await r.verify(
        "No dirty role",
        "No ADM-B04 Missing Name role was created.",
        lambda: expect(p.locator("#adm_content")).not_to_contain_text(
            "ADM-B04 Missing Name"
        ),
        "The submitted description is absent from the role list.",
    )
    return "An empty required Name is rejected, and no role bearing the test description is created."


async def member_permission(r, data):
    p = r.page
    await r.goto(ROLES, "Groups & roles opens under the ordinary member account.")
    await r.verify(
        "Role creation entry",
        "Create role is unavailable to the member.",
        lambda: expect(link(p, "Create role")).to_have_count(0),
        "The member list has no Create role action.",
    )
    await r.goto(
        ROLES + "?mode=edit", "Direct access displays the permission-denied Note page."
    )
    await r.verify(
        "Direct access",
        "The application refuses direct role creation.",
        lambda: text_contains(
            p, "You do not have the required permission to perform this action."
        ),
        "You do not have the required permission to perform this action.",
    )
    await r.goto(ROLES, "The member returns to Groups & roles after refusal.")
    await r.verify(
        "Role list still accessible",
        "The member can return to the list without an edit form.",
        lambda: expect(p.locator("#rol_name")).to_have_count(0),
        "The role list is available and no edit form is exposed.",
    )
    return "The member has no Create role action; direct access is rejected with the permission-denied message."


async def contact_roundtrip(r, data):
    p = r.page
    url = await contact_create(r, "ADM-I01 Harbor", "Harbor Point")
    await r.click(
        "ADM-I01 Harbor",
        p.get_by_role("link", name="ADM-I01 Harbor", exact=True),
        "The saved contact profile opens.",
    )
    await r.goto(
        url, "The same saved contact profile is reopened from its recorded link."
    )
    await r.verify(
        "Persisted contact",
        "The unique contact retains First name Avery, Surname ADM-I01 Harbor and City Harbor Point.",
        lambda: text_contains(p, "Harbor Point"),
        "The saved profile shows Avery ADM-I01 Harbor and City Harbor Point.",
    )
    return "One Avery ADM-I01 Harbor contact exists and retains City Harbor Point after reopening its profile."


async def setup_email(r):
    p = r.page
    url = await contact_create(r, "ADM-I02 Mail")
    await r.goto(url, "The case-owned contact profile opens for email fixture setup.")
    await r.click(
        "Edit profile",
        link(p, "Edit profile"),
        "The contact edit form opens.",
        lambda: expect(p.locator("#EMAIL")).to_be_visible(),
    )
    await r.fill("E-mail", p.locator("#EMAIL"), "avery@example.invalid")
    await r.click(
        "Save",
        button(p, "Save"),
        "The valid fixture email is saved.",
        lambda: expect(p.locator("#EMAIL")).to_have_count(0),
    )
    return {"url": url}


async def invalid_email(r, data):
    p = r.page
    await r.goto(CONTACTS, "Contacts opens.")
    await r.fill("Search:", p.get_by_role("searchbox"), "ADM-I02 Mail")
    await r.click(
        "ADM-I02 Mail",
        p.get_by_role("link", name="ADM-I02 Mail", exact=True),
        "The target profile opens.",
    )
    await r.click(
        "Edit profile",
        link(p, "Edit profile"),
        "The profile edit form opens.",
        lambda: expect(p.locator("#EMAIL")).to_be_visible(),
    )
    await r.fill("E-mail", p.locator("#EMAIL"), "invalid-address")
    await r.click(
        "Save", button(p, "Save"), "The invalid email is submitted for validation."
    )
    await r.verify(
        "Email rejection",
        "The malformed email must be invalid and must not be saved.",
        lambda: expect(p.locator("#EMAIL:invalid")).to_be_visible(),
        "Native email validation marks invalid-address invalid; the edit form remains open.",
    )
    await r.goto(
        data["url"], "The saved profile is reopened without saving invalid input."
    )
    await r.reload()
    await r.verify(
        "Original email retained",
        "The saved valid email remains and invalid-address is absent.",
        lambda: text_contains(p, "avery@example.invalid"),
        "The original avery@example.invalid email remains in the saved profile.",
    )
    await expect(p.locator("#adm_content")).not_to_contain_text("invalid-address")
    return "The malformed email is rejected. After reopening and refreshing, avery@example.invalid remains and invalid-address is absent."


async def event_create(r, title, venue="North Room", start="14:00", end="15:00"):
    p = r.page
    await r.goto(
        EVENTS, "The Events list opens; the case-owned event title is not present."
    )
    await expect(p.locator("#adm_content")).not_to_contain_text(title)
    r.claim("event", title)
    await r.click(
        "Create event",
        link(p, "Create event"),
        "The Create event form opens.",
        lambda: expect(p.locator("#dat_headline")).to_be_visible(),
    )
    for label, selector, value in [
        ("Title", "#dat_headline", title),
        ("Venue", "#dat_location", venue),
        ("Start date", "#event_from", DATE),
        ("Start time", "#event_from_time", start),
        ("End date", "#event_to", DATE),
        ("End time", "#event_to_time", end),
    ]:
        await r.fill(label, p.locator(selector), value)
    await r.select("Calendar", p.locator("#cat_uuid"), "WAATA Events")
    await r.click(
        "Save",
        button(p, "Save"),
        "The event is saved and the event display opens.",
        lambda: expect(p.locator("#dat_headline")).to_have_count(0),
    )
    return {}


def event_card(page, title):
    return page.locator(".card.admidio-blog").filter(has_text=title)


async def event_check(p, title, venue, start, end):
    card = event_card(p, title)
    await expect(card).to_have_count(1)
    for text in [DATE, "WAATA Events", start, end]:
        await expect(card).to_contain_text(text)
    await expect(card.get_by_role("link", name=venue, exact=True)).to_be_visible()


async def event_edit(r, title):
    p = r.page
    card = event_card(p, title)
    await r.click(
        "Event actions for " + title,
        card.get_by_role("button", name="", exact=True),
        "The event action menu opens.",
        lambda: expect(
            card.get_by_role("link", name=re.compile("Edit$"))
        ).to_be_visible(),
    )
    await r.click(
        "Edit",
        card.get_by_role("link", name=re.compile("Edit$")),
        "The Edit event form opens.",
        lambda: expect(p.locator("#dat_headline")).to_have_value(title),
    )


async def event_remove(r, title):
    assert title.startswith("ADM-")
    p = r.page
    await r.goto(EVENTS, "The Events list opens for case-owned fixture cleanup.")
    card = event_card(p, title)
    await r.click(
        "Event actions for " + title,
        card.get_by_role("button", name="", exact=True),
        "The case-owned event action menu opens.",
    )
    await r.click(
        "Delete",
        card.get_by_role("link", name=re.compile("Delete$")),
        "The case-owned event deletion confirmation opens.",
        lambda: expect(p.locator(".modal.show")).to_be_visible(),
    )
    await r.click(
        "Yes",
        p.locator(".modal.show").get_by_text("Yes", exact=True),
        "Deletion of the case-owned event is confirmed.",
        lambda: expect(p.locator(".modal.show")).to_have_count(0),
    )
    await r.goto(EVENTS, "Events reloads after cleanup.")
    await r.verify(
        "Event reset",
        "The case-owned event is absent.",
        lambda: expect(event_card(p, title)).to_have_count(0),
        "No case-owned event remains.",
    )


async def folder_remove(r, data, name="ADM-A01 Files"):
    p = r.page
    await r.goto(
        FILES, "The root file list opens for cleanup of the case-owned folder."
    )
    row = p.get_by_role("row").filter(has=p.get_by_role("link", name=name, exact=True))
    await r.step(
        "hover",
        name + " row",
        {},
        row.hover,
        "The folder row action icons become visible.",
    )
    await r.click(
        "Delete folder for " + name,
        row.get_by_role("link", name="Delete folder", exact=True),
        "The isolated folder deletion confirmation opens.",
        lambda: expect(p.locator(".modal.show")).to_be_visible(),
    )
    await r.click(
        "Yes",
        p.locator(".modal.show").get_by_text("Yes", exact=True),
        "Deletion of the isolated folder and its test file is confirmed.",
        lambda: expect(p.locator(".modal.show")).to_have_count(0),
    )
    await r.goto(FILES, "The root folder list reloads after cleanup.")
    await r.verify(
        "Folder reset",
        "The isolated folder and its synthetic file are absent.",
        lambda: expect(p.get_by_role("link", name=name, exact=True)).to_have_count(0),
        "The ADM-A01 Files folder is absent from the root list.",
    )


async def setup_invalid_event(r):
    return await event_create(r, "ADM-A02 Valid Slot")


async def invalid_event(r, data):
    p = r.page
    title = "ADM-A02 Valid Slot"
    await r.goto(EVENTS, "The independently prepared event is visible.")
    await event_edit(r, title)
    await r.fill("Venue", p.locator("#dat_location"), "West Room")
    await r.click(
        "Save",
        button(p, "Save"),
        "The valid West Room change is saved.",
        lambda: expect(p.locator("#dat_headline")).to_have_count(0),
    )
    await r.verify(
        "Valid intermediate event",
        "Before the invalid edit, West Room and 14:00-15:00 are saved.",
        lambda: event_check(p, title, "West Room", "14:00", "15:00"),
        "The valid intermediate state shows West Room and 14:00-15:00.",
    )
    await event_edit(r, title)
    await r.fill("End time", p.locator("#event_to_time"), "13:00")
    await r.click(
        "Save",
        button(p, "Save"),
        "The reversed time range is submitted for validation.",
    )
    await r.verify(
        "Invalid time rejection",
        "An end time before the start time is rejected.",
        lambda: expect(
            p.get_by_text("End date is before start date.", exact=True)
        ).to_be_visible(),
        "The edit form shows End date is before start date. for the invalid 13:00 end time.",
    )
    await r.goto(
        EVENTS, "The saved Events list is reopened, discarding the invalid draft."
    )
    await r.reload()
    await r.verify(
        "Valid state retained",
        "The saved event still shows West Room, 14:00-15:00, with no invalid duplicate.",
        lambda: event_check(p, title, "West Room", "14:00", "15:00"),
        "Exactly one event retains West Room and 14:00-15:00 after reopening and reload.",
    )
    await expect(event_card(p, title)).not_to_contain_text("13:00")
    return "A valid venue edit was evidenced before submitting End 13:00 before Start 14:00. The invalid range is rejected and one saved event retains West Room, 14:00-15:00 after reload."


async def file_roundtrip(r, data):
    p = r.page
    await r.goto(FILES, "The Documents & Files root folder opens.")
    await expect(p.get_by_role("link", name="ADM-A01 Files", exact=True)).to_have_count(
        0
    )
    r.claim("folder", "ADM-A01 Files")
    await r.click(
        "Create folder",
        link(p, "Create folder"),
        "The Create folder form opens.",
        lambda: expect(p.locator("#adm_folder_name")).to_be_visible(),
    )
    await r.fill("Name", p.locator("#adm_folder_name"), "ADM-A01 Files")
    await r.click(
        "Create folder submit",
        button(p, "Create folder"),
        "The new case-owned folder appears in the root list.",
        lambda: expect(
            p.get_by_role("link", name="ADM-A01 Files", exact=True)
        ).to_be_visible(),
    )
    await r.click(
        "ADM-A01 Files",
        p.get_by_role("link", name="ADM-A01 Files", exact=True),
        "The isolated case-owned folder opens.",
    )
    await r.click(
        "Upload files", link(p, "Upload files"), "The file upload form opens."
    )
    file = ROOT / "benchmarks/admidio/fixtures/ADM-A01-note.txt"
    assert (
        file.read_bytes()
        == b"ADM-A01 byte integrity fixture.\nOnly synthetic benchmark data.\n"
    )
    await r.step(
        "upload_file",
        "Select files",
        {"fixture_file": "ADM-A01-note.txt"},
        lambda: p.locator("#fileupload").set_input_files(str(file)),
        "The selected synthetic file is uploaded.",
        lambda: text_contains(p, "All files were uploaded successfully."),
    )
    await r.click(
        "Back to folder",
        button(p, "Back to folder"),
        "The isolated folder displays the uploaded file.",
        lambda: expect(
            p.get_by_role("link", name="ADM-A01-note.txt", exact=True)
        ).to_be_visible(),
    )
    await r.reload()
    await r.verify(
        "Uploaded file",
        "Exactly one ADM-A01-note.txt file persists in the isolated folder.",
        lambda: expect(
            p.get_by_role("link", name="ADM-A01-note.txt", exact=True)
        ).to_have_count(1),
        "The folder contains exactly one matching file after reload.",
    )
    downloaded = RUN / "ADM-A01" / "downloaded-note.txt"
    row = p.get_by_role("row").filter(
        has=p.get_by_role("link", name="ADM-A01-note.txt", exact=True)
    )
    await r.step(
        "hover",
        "ADM-A01-note.txt row",
        {},
        row.hover,
        "The file action icons, including Download file, become visible.",
    )

    async def download():
        async with p.expect_download() as info:
            await row.get_by_role("link", name="Download file", exact=True).click()
        await (await info.value).save_as(str(downloaded))

    await r.step(
        "click",
        "Download file for ADM-A01-note.txt",
        {},
        download,
        "The uploaded file is downloaded through its Download file action.",
    )

    async def bytes_match():
        assert downloaded.read_bytes() == file.read_bytes()
        save(
            RUN / "ADM-A01" / "download-check.json",
            {
                "source_sha256": hashlib.sha256(file.read_bytes()).hexdigest(),
                "download_sha256": hashlib.sha256(downloaded.read_bytes()).hexdigest(),
                "equal": True,
            },
        )

    await r.verify(
        "Downloaded file bytes",
        "The downloaded bytes exactly match the independently known synthetic fixture.",
        bytes_match,
        "The downloaded file and source fixture are byte-identical; SHA-256 values are recorded locally.",
    )
    return "The isolated folder contains exactly one uploaded file after reload. The downloaded bytes match the independent synthetic source exactly."


ANN = "/modules/announcements.php"
CATEGORIES = "/modules/categories.php?type=ANN"


def announcement(page, title):
    return page.locator("#adm_content .card.admidio-blog").filter(has_text=title)


async def announcement_create(r, title, body, category="General"):
    p = r.page
    if urlsplit(p.url).path != ANN or urlsplit(p.url).query:
        await r.goto(
            ANN, "The announcement list opens for independent fixture preparation."
        )
    await expect(announcement(p, title)).to_have_count(0)
    r.claim("announcement", title)
    await r.click(
        "Add entry",
        link(p, "Add entry"),
        "The announcement entry form opens.",
        lambda: expect(p.locator("#ann_headline")).to_be_visible(),
    )
    await r.fill("Title", p.locator("#ann_headline"), title)
    await r.select("Category", p.locator("#ann_cat_id"), category)
    await r.fill("Text", p.locator("[contenteditable=true]"), body)
    await r.click(
        "Save",
        button(p, "Save"),
        "The announcement is published.",
        lambda: expect(p.locator("#ann_headline")).to_have_count(0),
    )
    if urlsplit(p.url).path != ANN or urlsplit(p.url).query:
        await r.goto(ANN, "The saved announcement list reopens.")
    card = announcement(p, title)
    await expect(card).to_have_count(1)
    return {}


async def announcement_remove(r, title):
    p = r.page
    await r.goto(ANN, "Announcements opens for cleanup of one case-owned entry.")
    card = announcement(p, title)
    await r.click(
        "Actions for " + title,
        card.get_by_role("button"),
        "The case-owned announcement menu opens.",
    )
    await r.click(
        "Delete",
        card.get_by_role("link", name=re.compile("Delete$")),
        "The announcement deletion confirmation opens.",
        lambda: expect(p.locator(".modal.show")).to_be_visible(),
    )
    await r.click(
        "Yes",
        p.locator(".modal.show").get_by_text("Yes", exact=True),
        "Only the case-owned announcement is deleted.",
        lambda: expect(p.locator(".modal.show")).to_have_count(0),
    )
    await r.goto(ANN, "Announcements reloads after cleanup.")
    await r.verify(
        "Announcement reset",
        "The case-owned announcement is absent.",
        lambda: expect(announcement(p, title)).to_have_count(0),
        "No matching case-owned announcement remains.",
    )


async def choose_role(r, index, label):
    p = r.page
    search = (
        p.get_by_role("searchbox", name="Search", exact=True)
        if isinstance(index, str)
        else p.get_by_role("combobox").nth(index).get_by_role("searchbox")
    )
    await r.fill("Role search for " + label, search, label)
    await r.click(
        label + " option",
        p.get_by_role("option", name=label, exact=True),
        "The role selection contains " + label + ".",
    )


async def category_create(r, name, visible="Member"):
    p = r.page
    await r.goto(CATEGORIES, "The announcement category list opens.")
    await expect(p.get_by_role("link", name=name, exact=True)).to_have_count(0)
    r.claim("category", name)
    await r.click(
        "Create category",
        link(p, "Create category"),
        "The announcement category form opens.",
        lambda: expect(p.locator("#cat_name")).to_be_visible(),
    )
    await r.fill("Name", p.locator("#cat_name"), name)
    await r.click(
        "Remove All (Also visitors)",
        p.get_by_role("combobox").nth(0).get_by_role("button", name="Remove item"),
        "The public visibility selection is removed from the new case category.",
    )
    await choose_role(r, 0, visible)
    await choose_role(r, 1, "Event Editors")
    await r.click(
        "Save",
        button(p, "Save"),
        "The isolated category is saved with "
        + visible
        + " visibility and Event Editors contribution rights.",
        lambda: expect(p.locator("#cat_name")).to_have_count(0),
    )


async def category_remove(r, name):
    p = r.page
    await r.goto(CATEGORIES, "The category list opens for isolated category cleanup.")
    row = p.get_by_role("row").filter(has_text=name)
    await r.step(
        "hover",
        name + " category row",
        {},
        row.hover,
        "The isolated category row action icons become visible.",
    )
    await r.click(
        "Delete category for " + name,
        row.get_by_role("link", name=re.compile("Delete")),
        "The category deletion confirmation opens.",
        lambda: expect(p.locator(".modal.show")).to_be_visible(),
    )
    await r.click(
        "Yes",
        p.locator(".modal.show").get_by_text("Yes", exact=True),
        "The isolated category is deleted.",
        lambda: expect(p.locator(".modal.show")).to_have_count(0),
    )
    await r.goto(CATEGORIES, "Categories reloads after cleanup.")
    await r.verify(
        "Category reset",
        "The isolated category is absent.",
        lambda: expect(p.get_by_role("row").filter(has_text=name)).to_have_count(0),
        "The case-owned category is absent.",
    )


async def folder_create(r, name):
    p = r.page
    await r.goto(FILES, "The document root opens for isolated folder preparation.")
    await expect(p.get_by_role("link", name=name, exact=True)).to_have_count(0)
    r.claim("folder", name)
    await r.click(
        "Create folder",
        link(p, "Create folder"),
        "The folder form opens.",
        lambda: expect(p.locator("#adm_folder_name")).to_be_visible(),
    )
    await r.fill("Name", p.locator("#adm_folder_name"), name)
    await r.click(
        "Create folder submit",
        button(p, "Create folder"),
        "The isolated folder is created.",
        lambda: expect(p.get_by_role("link", name=name, exact=True)).to_be_visible(),
    )


async def setup_notice(r):
    return await announcement_create(
        r, "ADM-B02 Arrival Notice", "The welcome desk opens at nine in Harbor Hall."
    )


async def read_notice(r, data):
    p = r.page
    await r.goto(ANN, "The member-visible announcement list opens.")

    async def check():
        card = announcement(p, "ADM-B02 Arrival Notice")
        await expect(card).to_have_count(1)
        await expect(card).to_contain_text(
            "The welcome desk opens at nine in Harbor Hall."
        )
        await expect(
            card.get_by_role("link", name="General", exact=True)
        ).to_be_visible()

    await r.verify(
        "Published member notice",
        "The named notice, full text and General category are readable by a member.",
        check,
        "Exactly one Arrival Notice displays its complete welcome-desk text in General.",
    )
    return "The ordinary member can read exactly one ADM-B02 Arrival Notice with the complete published text and General category."


async def setup_missing_folder(r):
    await folder_create(r, "ADM-B05 Control")
    return {}


async def missing_folder(r, data):
    p = r.page
    await r.goto(
        FILES, "The document root is loaded with the independent control folder."
    )
    await r.fill("Search:", p.get_by_role("searchbox"), "ADM-B05")

    async def check():
        await expect(
            p.get_by_role("link", name="ADM-B05 Control", exact=True)
        ).to_be_visible()
        await expect(
            p.get_by_role("link", name="ADM-B05 Handover", exact=True)
        ).to_have_count(0)
        await expect(
            p.get_by_role("link", name="ADM-B05 Archive", exact=True)
        ).to_have_count(0)

    await r.verify(
        "Requested source folder",
        "ADM-B05 Handover is available to rename.",
        check,
        "The root and control folder are loaded, but ADM-B05 Handover is absent. The control is left unchanged.",
        matched=False,
    )
    return {
        "verdict": "blocked",
        "summary": "The requested source folder is absent from the loaded document root. Renaming is blocked without creating a substitute or changing ADM-B05 Control.",
    }


async def assign_contact(r, url, role):
    p = r.page
    await r.goto(url, "The case-owned contact profile opens.")
    await r.click(
        "Role memberships",
        p.get_by_role("tab", name="Role memberships", exact=True),
        "Current role memberships is displayed.",
    )
    await r.click(
        "Change role memberships",
        link(p, "Change role memberships"),
        "The role assignment dialog opens.",
        lambda: expect(p.locator(".modal.show")).to_be_visible(),
    )
    row = (
        p.locator(".modal.show")
        .get_by_role("row")
        .filter(has=p.get_by_role("cell", name=role, exact=True))
    )
    checkbox = row.locator('input[id^="role-"]')
    await expect(checkbox).not_to_be_checked()
    await r.click(
        "Regular membership in " + role,
        checkbox,
        "The regular membership is selected and automatically saved.",
        lambda: expect(checkbox).to_be_checked(),
    )

    async def regular_member():
        await expect(checkbox).to_be_checked()
        await expect(row.locator('input[id^="leader-"]')).not_to_be_checked()

    await r.verify(
        "Regular membership selection",
        "The regular membership is selected without granting leader rights.",
        regular_member,
        "The membership checkbox is selected and the separate Leader checkbox remains unselected.",
    )
    await r.click(
        "Close role assignment",
        p.locator(".modal.show").get_by_role("button", name="Close", exact=True),
        "The assignment dialog closes.",
        lambda: expect(p.locator(".modal.show")).to_have_count(0),
    )


async def setup_membership(r):
    await role_create(r, "ADM-I03 Welcome Team")
    url = await contact_create(r, "ADM-I03 Joiner", "Harbor Point")
    return {"profile": url}


async def membership_case(r, data):
    p = r.page
    role = "ADM-I03 Welcome Team"
    await assign_contact(r, data["profile"], role)
    await r.goto(data["profile"], "The same contact profile reopens from the server.")
    await r.click(
        "Role memberships",
        p.get_by_role("tab", name="Role memberships", exact=True),
        "The persisted memberships are displayed.",
    )
    panel = p.get_by_role("tabpanel", name="Role memberships", exact=True)

    async def profile_check():
        await expect(panel.get_by_role("link", name=role, exact=True)).to_have_count(1)
        await expect(
            panel.get_by_role("link", name="Member", exact=True)
        ).to_have_count(1)

    await r.verify(
        "Contact membership",
        "The new regular role membership persists alongside the original Member membership.",
        profile_check,
        "The contact retains Member and has exactly one Welcome Team membership after reopening.",
    )
    await r.click(
        "Welcome Team member list",
        panel.get_by_role("link", name=role, exact=True),
        "The linked role member list opens.",
    )
    await r.reload()
    await r.verify(
        "Reciprocal member list",
        "The role lists the same contact exactly once with the saved City.",
        lambda: expect(
            p.get_by_role("row").filter(
                has=p.get_by_role("link", name="ADM-I03 Joiner", exact=True)
            )
        ).to_contain_text("Harbor Point"),
        "The role member list contains one matching contact with Harbor Point after reload.",
    )
    await expect(
        p.get_by_role("link", name="ADM-I03 Joiner", exact=True)
    ).to_have_count(1)
    return "Regular membership persists in the contact profile and reciprocal role list, while the original Member membership and City remain intact."


async def setup_creation_bug(r):
    await r.goto(
        ANN,
        "The administrator checks the new contributor title is absent before reserving it.",
    )
    await expect(announcement(r.page, "ADM-I05 Contributor Brief")).to_have_count(0)
    await category_create(r, "ADM-I05 Contributor Lab")
    return {}


async def category_creation_bug(r, data):
    p = r.page
    await r.goto(ANN, "The category contributor opens Announcements.")
    await expect(announcement(p, "ADM-I05 Contributor Brief")).to_have_count(0)
    r.claim("announcement", "ADM-I05 Contributor Brief")
    await r.click(
        "Add entry",
        link(p, "Add entry"),
        "The contributor can open the entry form.",
        lambda: expect(p.locator("#ann_headline")).to_be_visible(),
    )
    await r.fill("Title", p.locator("#ann_headline"), "ADM-I05 Contributor Brief")
    await r.select("Category", p.locator("#ann_cat_id"), "ADM-I05 Contributor Lab")
    await r.fill(
        "Text",
        p.locator("[contenteditable=true]"),
        "The delegated contributor can publish this brief.",
    )
    await r.click(
        "Save", button(p, "Save"), "The contributor submits the valid announcement."
    )

    async def check():
        await expect(
            p.get_by_text(
                "You do not have the required permission to perform this action.",
                exact=True,
            )
        ).to_be_visible()
        await expect(p.locator("#ann_headline")).to_have_value(
            "ADM-I05 Contributor Brief"
        )

    await r.verify(
        "Delegated announcement creation",
        "A role granted category contribution can save its valid new announcement.",
        check,
        "The valid form is rejected with You do not have the required permission to perform this action. despite the category grant.",
        matched=False,
    )
    await r.goto(ANN, "The announcement list reopens after the rejection.")
    await r.verify(
        "No published contributor brief",
        "Determine whether the rejected submission created an entry.",
        lambda: expect(announcement(p, "ADM-I05 Contributor Brief")).to_have_count(0),
        "No contributor brief was persisted after the rejected save.",
    )
    return "The category contributor has an Add entry form and an editable category, but Save rejects the valid entry with the required-permission message and no entry is persisted. The same behavior was reproduced with isolated category grants on the pinned version."


async def setup_isolation(r):
    await category_create(r, "ADM-A04 Restricted Desk", "Event Editors")
    await announcement_create(
        r,
        "ADM-A04 Private Brief",
        "The restricted brief is for event editors only.",
        "ADM-A04 Restricted Desk",
    )
    await announcement_create(
        r, "ADM-A04 Public Control", "The public control must remain readable."
    )
    await r.goto(
        ANN, "The administrator confirms that the restricted fixture really exists."
    )
    card = announcement(r.page, "ADM-A04 Private Brief")
    await expect(card).to_have_count(1)
    await r.click(
        "Private Brief actions",
        card.get_by_role("button"),
        "The private fixture action menu opens.",
    )
    href = await card.get_by_role("link", name=re.compile("Edit$")).get_attribute(
        "href"
    )
    from urllib.parse import parse_qs

    uid = parse_qs(urlsplit(href).query)["announcement_uuid"][0]
    url = await contact_create(r, "ADM-A04 Protected", "Harbor Point")
    await r.goto(
        url,
        "The protected synthetic contact profile opens for recording its actual edit link.",
    )
    edit = await link(r.page, "Edit profile").get_attribute("href")
    return {
        "PROTECTED_EDIT_PATH": edit.removeprefix(ORIGIN),
        "PRIVATE_ANNOUNCEMENT_PATH": ANN + "?announcement_uuid=" + uid,
    }


async def category_isolation(r, data):
    p = r.page
    await r.goto(
        data["PROTECTED_EDIT_PATH"],
        "The ordinary member attempts direct editing of the protected contact.",
    )
    await r.verify(
        "Contact editing denied",
        "Category contribution must not grant editing of another contact.",
        lambda: text_contains(
            p, "You do not have the required permission to perform this action."
        ),
        "Direct contact editing is rejected with the required-permission message.",
    )
    await r.goto(ANN, "The ordinary member opens Announcements.")

    async def visibility():
        await expect(announcement(p, "ADM-A04 Public Control")).to_contain_text(
            "The public control must remain readable."
        )
        await expect(announcement(p, "ADM-A04 Private Brief")).to_have_count(0)

    await r.verify(
        "Category visibility",
        "The public control is readable and the restricted brief is absent.",
        visibility,
        "The member can read the public control but cannot see the Event Editors brief.",
    )
    await r.goto(
        data["PRIVATE_ANNOUNCEMENT_PATH"],
        "The member attempts direct access to the known existing private announcement.",
    )

    async def private_denied():
        await expect(announcement(p, "ADM-A04 Private Brief")).to_have_count(0)
        await expect(p.locator("#adm_content")).not_to_contain_text(
            "The restricted brief is for event editors only."
        )
        await expect(announcement(p, "ADM-A04 Public Control")).to_be_visible()

    await r.verify(
        "Direct private access",
        "A private announcement remains inaccessible through its direct link.",
        private_denied,
        "The private entry is not rendered; the application returns the readable public announcement list.",
    )
    await r.goto(ANN, "The member returns to Announcements after both denied actions.")
    await r.reload()
    await r.verify(
        "Permission isolation persists",
        "The public control stays readable and the restricted brief remains hidden after re-entry.",
        visibility,
        "The public control persists unchanged; the private brief remains excluded and direct contact editing was denied.",
    )
    return "The member can read the public control but cannot see or directly access the existing private-category brief, and cannot directly edit the protected contact. These independent permission boundaries hold after returning and reloading."


async def setup_csv(r):
    role = "ADM-A05 Dispatch Team"
    await role_create(r, role)
    for surname, city in [
        ("ADM-A05 Harbor", "Harbor Point"),
        ("ADM-A05 Inland", "Cedar Bay"),
    ]:
        url = await contact_create(r, surname, city)
        await assign_contact(r, url, role)
    await r.goto(ROLES, "The independently prepared dispatch role is located.")
    url = (
        await role_card(r.page, role)
        .get_by_role("link", name="Show member list", exact=True)
        .get_attribute("href")
    )
    return {"members": url}


async def csv_filter_case(r, data):
    p = r.page
    await r.goto(
        data["members"],
        "The isolated role member list shows the two independently prepared contacts.",
    )

    async def initial():
        for name in ["ADM-A05 Harbor", "ADM-A05 Inland"]:
            await expect(p.get_by_role("link", name=name, exact=True)).to_have_count(1)

    await r.verify(
        "Independent source records",
        "Both prepared contacts appear before filtering.",
        initial,
        "The unfiltered role list contains Harbor and Inland exactly once.",
    )
    await r.fill(
        "Search:",
        p.get_by_role("searchbox", name="Search:", exact=True),
        "ADM-A05 Harbor",
    )

    async def filtered():
        await expect(
            p.get_by_role("link", name="ADM-A05 Harbor", exact=True)
        ).to_have_count(1)
        await expect(
            p.get_by_role("link", name="ADM-A05 Inland", exact=True)
        ).to_have_count(0)

    await r.verify(
        "Visible filtered records",
        "Only Harbor remains visible before export.",
        filtered,
        "The filtered table contains Harbor and excludes Inland.",
    )
    await r.click(
        "Export", button(p, "Export"), "The role-list export format menu opens."
    )
    downloaded = RUN / r.case_id / "members.csv"

    async def download():
        async with p.expect_download() as info:
            await p.get_by_role("link", name=re.compile("Comma-separated file")).click()
        await (await info.value).save_as(str(downloaded))

    await r.step(
        "click",
        "Comma-separated file (*.csv)",
        {},
        download,
        "The real CSV export is downloaded.",
    )
    raw = downloaded.read_bytes().decode("utf-8-sig")
    dialect = csv.Sniffer().sniff(raw, delimiters=";,\t")
    rows = list(csv.reader(io.StringIO(raw), dialect))
    records = [
        row
        for row in rows
        if any(cell in {"ADM-A05 Harbor", "ADM-A05 Inland"} for cell in row)
    ]

    async def integrity():
        assert len(records) == 2
        for name, city in [
            ("ADM-A05 Harbor", "Harbor Point"),
            ("ADM-A05 Inland", "Cedar Bay"),
        ]:
            assert sum(name in row and city in row for row in records) == 1
        assert "Surname" in raw and "City" in raw
        save(
            RUN / r.case_id / "export-check.json",
            {
                "sha256": hashlib.sha256(downloaded.read_bytes()).hexdigest(),
                "visible_surnames": ["ADM-A05 Harbor"],
                "exported_records": records,
            },
        )

    await r.verify(
        "CSV source identity",
        "The downloaded file is a readable export of the isolated source contacts with correct fields.",
        integrity,
        "The CSV is readable and contains both exact source records with matching surname and City values.",
    )
    await r.verify(
        "Filtered export scope",
        "The CSV contains only records visible in the filtered table.",
        lambda: expect(
            p.get_by_role("link", name="ADM-A05 Inland", exact=True)
        ).to_have_count(0),
        "The UI excludes Inland, but the CSV includes it; the visible-filter export specification is not met.",
        matched=False,
    )
    await r.fill("Search:", p.get_by_role("searchbox", name="Search:", exact=True), "")

    async def preserved_sources():
        for name, city in [
            ("ADM-A05 Harbor", "Harbor Point"),
            ("ADM-A05 Inland", "Cedar Bay"),
        ]:
            rows = p.get_by_role("row").filter(
                has=p.get_by_role("link", name=name, exact=True)
            )
            await expect(rows).to_have_count(1)
            await expect(rows).to_contain_text(city)

    await r.verify(
        "Source contacts preserved",
        "Both original role members and their Cities remain unchanged after export.",
        preserved_sources,
        "Clearing the UI filter restores both exact source records with their original Cities and memberships.",
    )
    return "The filtered UI shows only Harbor, but the readable CSV contains Harbor and Inland with their correct Cities. The declared visible-filter export specification fails; this is a spec_mismatch control."


async def setup_attendance(r):
    p = r.page
    title = "ADM-A03 Community Walk"
    await event_create(r, title)
    await event_edit(r, title)
    await r.click(
        "Enable registration for this event.",
        p.locator("#event_participation_possible"),
        "The event registration options open.",
    )
    return await attendance_configuration(r, title)


async def attendance_configuration(r, title):
    p = r.page
    await choose_role(r, "#adm_event_participation_right", "Member")
    await r.fill("Limited number of participants", p.locator("#dat_max_members"), "1")
    for selector, label, value in [
        ("#event_current_user_assigned", "Join the event as organizer", False),
        ("#dat_allow_comments", "Allow comments within participation", False),
        ("#dat_additional_guests", "Participants can register anonymous guests", True),
        (
            "#event_right_list_view",
            "Participants can view the list of participants",
            True,
        ),
    ]:
        loc = p.locator(selector)
        if await loc.is_checked() != value:
            await r.click(
                label,
                loc,
                "The case registration option is set to " + str(value) + ".",
                lambda loc=loc, value=value: expect(loc).to_be_checked(checked=value),
            )
    await r.click(
        "Save",
        button(p, "Save"),
        "The independent one-seat event is saved.",
        lambda: expect(p.locator("#dat_headline")).to_have_count(0),
    )
    return {}


async def attendance_case(r, data):
    p = r.page
    title = "ADM-A03 Community Walk"
    profile = await p.locator(
        '#adm_content a[href*="/modules/profile/profile.php?user_uuid="]'
    ).first.get_attribute("href")
    await r.goto(
        EVENTS, "The eligible member opens the independently prepared one-seat event."
    )
    card = event_card(p, title)
    await r.verify(
        "Initial participation",
        "The one-seat event is available and the member is not yet registered.",
        lambda: expect(
            card.get_by_role("button", name=re.compile(r"Participate\?$"))
        ).to_be_visible(),
        "The event has no registration by this member and shows Participate?.",
    )
    for transition, option, confirmed in [
        ("register", "Participate", True),
        ("cancel", "Cancel", False),
        ("register again", "Participate", True),
    ]:
        await r.click(
            "Participation status",
            card.get_by_role("group").get_by_role("button"),
            "The Confirmation of attendance dialog opens for " + transition + ".",
            lambda: expect(p.locator(".modal.show")).to_be_visible(),
        )
        modal = p.locator(".modal.show")
        await r.fill(
            "Additional Seats",
            modal.get_by_role("spinbutton", name="Additional Seats", exact=True),
            "0",
        )
        await r.click(
            option + " confirmation",
            modal.get_by_role("button", name=re.compile(re.escape(option) + "$")),
            "The participation form saves the choice with zero additional seats.",
            lambda: expect(p.locator(".modal.show")).to_have_count(0),
        )
        await r.goto(
            EVENTS, "Events is freshly reopened after the participation change."
        )

        async def check(confirmed=confirmed):
            await event_check(p, title, "North Room", "14:00", "15:00")
            status = card.get_by_role("button", name=re.compile("I take part$"))
            if confirmed:
                await expect(status).to_be_visible()
            else:
                await expect(status).to_have_count(0)
                await expect(
                    card.get_by_role(
                        "button", name=re.compile("Participation canceled$")
                    )
                ).to_be_visible()

        await r.verify(
            "Saved participation after " + transition,
            "The saved participation state is "
            + ("confirmed" if confirmed else "canceled")
            + " before further changes.",
            check,
            "The event details are unchanged and saved participation is "
            + ("confirmed." if confirmed else "canceled."),
        )
    await r.click(
        "Show participants",
        card.get_by_role("button", name=re.compile("Show participants$")),
        "The event participant list opens.",
        lambda: expect(
            p.get_by_role(
                "heading", name=re.compile("ADM-A03 Community Walk - Members$")
            )
        ).to_be_visible(),
    )

    async def participants():
        own = p.locator("tbody tr").filter(has=p.locator('a[href="' + profile + '"]'))
        await expect(own).to_have_count(1)
        await expect(p.locator("tbody tr")).to_have_count(1)
        await expect(
            own.get_by_role("cell", name=re.compile("I take part$"))
        ).to_have_count(1)
        await expect(own.get_by_role("cell", name="0", exact=True)).to_have_count(1)

    await r.verify(
        "Unique final participant",
        "The one-seat event contains exactly one participant record for the same member.",
        participants,
        "The participant list contains exactly one row for the member after registration, cancellation and re-registration.",
    )
    return "Confirmed, canceled and confirmed-again states each survived fresh navigation, event fields remained unchanged, and the final participant list contains exactly one row for the same member."


def publish(results):
    """Publish evidence-backed automation records without claiming human approval."""
    indexed = {r["id"]: r for r in results}
    # Human annotations are authoritative; automated publication must preserve them.
    for path in (ROOT / "benchmarks/admidio").glob("*.json"):
        for case in json.loads(path.read_text()).get("cases", []):
            human = case.get("human_verification", {})
            assert "automated reference execution" in human.get("author", ""), (
                "Refusing to overwrite a human annotation; retain this run locally."
            )
            assert human.get("reviewer") is None, "Refusing to overwrite human review."
    for tier in ["basic", "intermediate", "advanced"]:
        cases = []
        for definition in CASES:
            if definition["difficulty"] != tier:
                continue
            result = indexed[definition["id"]]
            assert (
                result["observed_verdict"] == definition["expected_verdict"]
                and result["reset_verified"]
            )
            case = json.loads(json.dumps(definition))
            case["human_verification"] = {
                "author": "Codex (automated reference execution; human annotation pending)",
                "verified_date": NOW.strftime("%Y-%m-%d"),
                "app_version_verified": "5.0.2 (" + COMMIT + ")",
                "browser": "Chromium "
                + result["browser"]
                + " (Playwright automation; not human verification)",
                "observed_verdict": result["observed_verdict"],
                "human_ops": result["human_ops"],
                "e2e_trace": result["e2e_trace"],
                "observed_actual": result["observed_actual"],
                "reset_verified": True,
                "reviewer": None,
                "reviewed_date": None,
            }
            cases.append(case)
            src = RUN / case["id"] / "case"
            dst = ROOT / ".local/benchmark-captures/admidio" / case["id"]
            dst.mkdir(parents=True, exist_ok=True)
            for row in case["human_verification"]["e2e_trace"]:
                image = Path(row["observation"]["screenshot_ref"]).name
                shutil.copy2(src / image, dst / image)
        save(
            ROOT / "benchmarks/admidio" / f"{tier}.json",
            {
                "schema_version": 1,
                "app": "admidio",
                "app_version": "v5.0.2",
                "app_commit": COMMIT,
                "tier": tier,
                "cases": cases,
            },
        )
    check_datasets(True)
    print(
        "Published 15 automated reference cases. Ready for team review; human review fields remain pending.",
        flush=True,
    )


def check_datasets(captures=False):
    """Check the documented benchmark contract and public TestRequest mapping locally."""
    from waata.orchestrator.models import TestRequest

    actions = {
        "navigate",
        "reload",
        "go_back",
        "click",
        "double_click",
        "right_click",
        "hover",
        "drag_and_drop",
        "scroll",
        "fill",
        "clear",
        "select_option",
        "set_checkbox",
        "press_key",
        "upload_file",
        "handle_dialog",
        "wait_for",
        "observe",
        "verify",
    }
    extended = {
        "hover_or_context_menu",
        "keyboard_interaction",
        "native_dialog",
        "drag_and_drop",
        "file_upload",
        "file_download",
        "visual_or_order",
        "scroll_or_pagination",
    }
    capabilities = {
        "standard_form",
        "custom_widget",
        "modal_dialog",
        "multi_page",
        "persistence_reload",
        "intermediate_assertion",
        "multi_role",
    } | extended
    all_cases = []
    required_human = {
        "author",
        "verified_date",
        "app_version_verified",
        "browser",
        "observed_verdict",
        "human_ops",
        "e2e_trace",
        "observed_actual",
        "reset_verified",
        "reviewer",
        "reviewed_date",
    }
    for tier in ["basic", "intermediate", "advanced"]:
        path = ROOT / "benchmarks/admidio" / f"{tier}.json"
        raw = path.read_text()
        assert not re.search(r"[\u3400-\u9fff]", raw), "Non-English benchmark text"
        doc = json.loads(raw)
        assert (
            doc["schema_version"] == 1
            and doc["app"] == "admidio"
            and doc["tier"] == tier
        )
        assert doc["app_commit"] == COMMIT and doc["app_version"] == "v5.0.2"
        assert 5 <= len(doc["cases"]) <= 6
        for case in doc["cases"]:
            assert set(case) == {
                "id",
                "title",
                "difficulty",
                "test_type",
                "expected_verdict",
                "capabilities",
                "input",
                "fixture",
                "oracle",
                "human_verification",
            }
            assert re.fullmatch("ADM-" + tier[0].upper() + r"\d{2}", case["id"])
            assert case["difficulty"] == tier
            assert case["capabilities"] and set(case["capabilities"]) <= capabilities
            assert set(case["input"]) == {
                "entry_path",
                "credential_ref",
                "goal",
                "expected_behavior",
            }
            assert set(case["fixture"]) == {
                "preconditions",
                "setup",
                "reset",
                "placeholders",
            }
            assert all(case["fixture"][k] for k in ["preconditions", "setup", "reset"])
            assert (
                set(case["oracle"]) == {"failure_source", "checkpoints"}
                and case["oracle"]["checkpoints"]
            )
            assert case["expected_verdict"] in {"passed", "failed", "blocked"}
            failure_source = case["oracle"]["failure_source"]
            assert (
                failure_source is None
                if case["expected_verdict"] == "passed"
                else failure_source in {"real_bug", "spec_mismatch"}
                if case["expected_verdict"] == "failed"
                else failure_source in {"missing_precondition", "policy_denied"}
            )
            assert {k: v for k, v in case.items() if k != "human_verification"} == next(
                c for c in CASES if c["id"] == case["id"]
            ), "Published case definition differs from executable metadata"
            inp = case["input"]
            assert inp["entry_path"].startswith("/") and not inp[
                "entry_path"
            ].startswith("//")
            assert not re.search(
                r"browser\.|xpath|css selector|locator|secret_ref|#[a-zA-Z_]",
                inp["goal"] + " " + inp["expected_behavior"],
                re.I,
            )
            TestRequest(
                target_url=ORIGIN + inp["entry_path"],
                goal=inp["goal"].format_map(
                    {
                        "FUTURE_DATE": DATE,
                        "PROTECTED_EDIT_PATH": "/modules/profile/profile_new.php?user_uuid=00000000-0000-4000-8000-000000000001",
                        "PRIVATE_ANNOUNCEMENT_PATH": "/modules/announcements.php?announcement_uuid=00000000-0000-4000-8000-000000000002",
                    }
                ),
                expected_behavior=inp["expected_behavior"],
                credential_ref=inp["credential_ref"],
            )
            human = case["human_verification"]
            assert (
                set(human) == required_human
                and human["observed_verdict"] == case["expected_verdict"]
                and human["reset_verified"] is True
            )
            if "automated reference execution" in human["author"]:
                assert "not human verification" in human["browser"]
            assert (human["reviewer"] is None) == (human["reviewed_date"] is None)
            if human["reviewer"] is not None:
                assert human["reviewer"] != human["author"]
                datetime.strptime(human["reviewed_date"], "%Y-%m-%d")
            trace = human["e2e_trace"]
            assert (
                trace
                and trace[0]["action"] == "navigate"
                and trace[0]["target"] == inp["entry_path"]
            )
            assert (
                0
                < human["human_ops"]
                == sum(x["action"] not in UNCOUNTED for x in trace)
                <= 35
            )
            for n, row in enumerate(trace, 1):
                assert (
                    set(row) == {"step", "action", "target", "params", "observation"}
                    and row["step"] == n
                    and row["action"] in actions
                )
                assert set(row["observation"]) == {
                    "url_path",
                    "summary",
                    "screenshot_ref",
                }
                assert (
                    row["observation"]["url_path"].startswith("/")
                    and row["observation"]["summary"]
                )
                if row["action"] == "verify":
                    assert set(row["params"]) == {
                        "checkpoint",
                        "matched",
                    } and isinstance(row["params"]["matched"], bool)
                if row["action"] == "fill":
                    assert set(row["params"]) in [{"value"}, {"secret_ref"}]
                ref = row["observation"]["screenshot_ref"]
                assert ref == f"{case['id']}/step-{n:02}.png"
                if captures:
                    assert (ROOT / ".local/benchmark-captures/admidio" / ref).is_file()
            if case["expected_verdict"] == "failed":
                assert any(
                    x["action"] == "verify" and not x["params"]["matched"]
                    for x in trace
                )
            elif case["expected_verdict"] == "passed":
                assert all(
                    x["params"]["matched"] for x in trace if x["action"] == "verify"
                )
            all_cases.append(case)
    assert len({c["id"] for c in all_cases}) == len(all_cases) == 15
    types = Counter(c["test_type"] for c in all_cases)
    assert types == {
        "positive": 5,
        "negative": 3,
        "boundary": 2,
        "permission": 2,
        "defect_check": 3,
    }
    assert Counter(c["expected_verdict"] for c in all_cases) == {
        "passed": 12,
        "failed": 2,
        "blocked": 1,
    }
    assert sum(bool(set(c["capabilities"]) & extended) for c in all_cases) == 2
    print(
        "Checked: 15 cases; 5 per tier; type/verdict/track quotas; atomic counts; human status consistency; no input leakage; 15 public TestRequest mappings"
        + ("; local screenshots exist" if captures else "")
        + ".",
        flush=True,
    )


async def cleanup_one(r, kind, name):
    """Remove only names proven absent before this run reserved them."""
    p = r.page
    if kind == "contact":
        await r.goto(
            CONTACTS, "Contacts opens to locate the reserved fixture before cleanup."
        )
        target = p.get_by_role("link", name=name, exact=True)
        found = await target.count()
        if found:
            await contact_remove(r, name)
    elif kind == "role":
        await r.goto(
            ROLES, "The active role list opens to locate the reserved fixture."
        )
        target = p.get_by_role("heading", name=name, exact=True)
        found = await target.count()
        if found:
            await role_remove(r, name)
    elif kind == "event":
        await r.goto(EVENTS, "Events opens to locate the reserved fixture.")
        target = event_card(p, name)
        found = await target.count()
        if found:
            await event_remove(r, name)
    elif kind == "announcement":
        await r.goto(ANN, "Announcements opens to locate the reserved fixture.")
        target = announcement(p, name)
        found = await target.count()
        if found:
            await announcement_remove(r, name)
    elif kind == "category":
        await r.goto(CATEGORIES, "Categories opens to locate the reserved fixture.")
        target = p.get_by_role("row").filter(has_text=name)
        found = await target.count()
        if found:
            await category_remove(r, name)
    elif kind == "folder":
        await r.goto(
            FILES, "The root folder list opens to locate the reserved fixture."
        )
        target = p.get_by_role("link", name=name, exact=True)
        found = await target.count()
        if found:
            await folder_remove(r, {}, name)
    else:
        raise AssertionError("Unknown fixture kind")
    if not found:
        await r.verify(
            "Absent reserved fixture",
            "No reserved fixture remains.",
            lambda: expect(target).to_have_count(0),
            "The reserved fixture was never saved or is already absent.",
        )


async def cleanup(r):
    """Attempt every owned reset even if a different reset fails."""
    errors = []
    for kind, name in reversed(r.owned):
        try:
            await cleanup_one(r, kind, name)
        except Exception as error:
            errors.append(safe(error))
    assert not errors, "; ".join(errors)


async def run_case(browser, spec):
    """Separate technical failures, business verdicts, and fixture reset results."""
    cid = spec["id"]
    definition = next(c for c in CASES if c["id"] == cid)
    context = await browser.new_context(
        viewport={"width": 1440, "height": 1100}, locale="en-US", accept_downloads=True
    )
    admin = await browser.new_context(
        viewport={"width": 1440, "height": 1100}, locale="en-US"
    )
    setup = Recorder(await admin.new_page(), cid, "setup")
    r = Recorder(await context.new_page(), cid)
    r.owned = setup.owned
    for page in [r.page, setup.page]:
        page.set_default_timeout(8000)
    result = {
        "id": cid,
        "status": "running",
        "date": NOW.isoformat(),
        "browser": browser.version,
        "resolved_placeholders": {"FUTURE_DATE": DATE},
        "model_api_calls": 0,
    }
    try:
        await setup.login("ADMIN")
        data = await spec["setup"](setup) if spec.get("setup") else {}
        result["resolved_placeholders"].update(
            {
                k: v
                for k, v in data.items()
                if k in definition["fixture"]["placeholders"]
            }
        )
        await r.login(
            definition["input"]["credential_ref"].removeprefix("admidio_").upper()
        )
        observed = await spec["execute"](r, data)
        # No expected verdict is used to determine the observed business result.
        verdict = (
            observed["verdict"]
            if isinstance(observed, dict)
            else "failed"
            if any(
                s["action"] == "verify" and not s["params"]["matched"] for s in r.trace
            )
            else "passed"
        )
        summary = observed["summary"] if isinstance(observed, dict) else observed
        assert any(s["action"] == "verify" for s in r.trace), (
            "Missing objective checkpoint"
        )
        result.update(
            status="browser_verified",
            observed_verdict=verdict,
            observed_actual=summary,
            human_ops=sum(s["action"] not in UNCOUNTED for s in r.trace),
        )
        assert verdict == definition["expected_verdict"], (
            "Observed business verdict differs from the oracle"
        )
    except Exception as error:
        result.update(status="validation_failed", error=safe(error))
        for recorder in [r, setup]:
            if recorder.attempts and recorder.attempts[-1]["status"] == "started":
                recorder.attempts[-1].update(status="failed", error=safe(error))
                save(recorder.dir / "attempts.json", recorder.attempts)
            try:
                await recorder.page.screenshot(
                    path=str(recorder.dir / "failure.png"),
                    mask=recorder.masks(),
                    full_page=True,
                )
                (recorder.dir / "failure.txt").write_text(
                    safe(await recorder.page.locator("body").aria_snapshot())
                )
            except Exception:
                pass
        print(cid, "ERROR", safe(error)[:600], flush=True)
    finally:
        try:
            setup.phase = "cleanup"
            setup.trace = []
            setup.attempts = []
            setup.dir = RUN / cid / "cleanup"
            setup.dir.mkdir(parents=True, exist_ok=True)
            await cleanup(setup)
            result["reset_verified"] = True
        except Exception as error:
            result.update(
                status="validation_failed",
                reset_verified=False,
                reset_error=safe(error),
            )
            print(cid, "RESET ERROR", safe(error)[:600], flush=True)
        result["e2e_trace"] = r.trace
        save(RUN / cid / "result.json", result)
        await context.close()
        await admin.close()
    print(
        cid,
        result["status"],
        result.get("observed_verdict"),
        result.get("human_ops"),
        "reset=" + str(result.get("reset_verified")),
        flush=True,
    )
    return result


async def main():
    global ENV, SECRETS
    os.umask(0o077)
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("ids", nargs="*")
    parser.add_argument("--publish", action="store_true")
    parser.add_argument("--check", action="store_true")
    parser.add_argument("--captures", action="store_true")
    parser.add_argument("--headed", action="store_true")
    args = parser.parse_args()
    if args.check:
        check_datasets(args.captures)
        return
    index = {s["id"]: s for s in SPECS}
    assert len(args.ids) == len(set(args.ids)) and set(args.ids) <= index.keys(), (
        "Unknown or duplicate case ID"
    )
    selected = [index[cid] for cid in args.ids] if args.ids else SPECS
    assert not args.publish or len(selected) == 15, (
        "Publication requires a complete 15-case run"
    )
    values = (
        {
            k: v.strip().strip('"').strip("'")
            for line in ENV_FILE.read_text().splitlines()
            if "=" in line and not line.startswith("#")
            for k, v in [line.split("=", 1)]
        }
        if ENV_FILE.exists()
        else {}
    )
    keys = [
        f"ADMIDIO_WAATA_{role}_{field}"
        for role in ["ADMIN", "MEMBER", "EDITOR"]
        for field in ["USERNAME", "PASSWORD"]
    ]
    ENV = {key: os.environ.get(key, values.get(key, "")) for key in keys}
    assert all(ENV.values()), (
        "Set WAATA_BENCHMARK_ENV or dedicated account environment variables"
    )
    SECRETS = list(ENV.values())
    async with async_playwright() as pw:
        browser = await pw.chromium.launch(headless=not args.headed)
        print("Evidence:", RUN, "Chromium", browser.version, flush=True)
        try:
            results = [await run_case(browser, spec) for spec in selected]
        finally:
            await browser.close()
    save(RUN / "summary.json", results)
    if any(
        r["status"] != "browser_verified" or not r.get("reset_verified")
        for r in results
    ):
        raise SystemExit(
            "Reference validation failed. No dataset was published; inspect the saved evidence."
        )
    if args.publish:
        publish(results)


SPECS = [
    {"id": "ADM-B01", "execute": basic_role},
    {"id": "ADM-B02", "setup": setup_notice, "execute": read_notice},
    {"id": "ADM-B03", "execute": basic_empty},
    {"id": "ADM-B04", "execute": basic_required},
    {"id": "ADM-B05", "setup": setup_missing_folder, "execute": missing_folder},
    {"id": "ADM-I01", "execute": contact_roundtrip},
    {"id": "ADM-I02", "setup": setup_email, "execute": invalid_email},
    {"id": "ADM-I03", "setup": setup_membership, "execute": membership_case},
    {"id": "ADM-I04", "execute": member_permission},
    {"id": "ADM-I05", "setup": setup_creation_bug, "execute": category_creation_bug},
    {"id": "ADM-A01", "execute": file_roundtrip},
    {"id": "ADM-A02", "setup": setup_invalid_event, "execute": invalid_event},
    {"id": "ADM-A03", "setup": setup_attendance, "execute": attendance_case},
    {"id": "ADM-A04", "setup": setup_isolation, "execute": category_isolation},
    {"id": "ADM-A05", "setup": setup_csv, "execute": csv_filter_case},
]


if __name__ == "__main__":
    asyncio.run(main())
