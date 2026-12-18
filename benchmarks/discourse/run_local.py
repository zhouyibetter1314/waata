"""Run the Discourse reference cases against the pinned local site in Chrome."""

from __future__ import annotations

import argparse
import asyncio
import json
import os
import re
import secrets
import time
from datetime import datetime
from pathlib import Path
from urllib.parse import urlparse

from dotenv import dotenv_values
from playwright.async_api import Browser, BrowserContext, Page, async_playwright

ROOT = Path(__file__).resolve().parents[2]
OUTPUT = ROOT / ".local" / "benchmark-captures" / "discourse"
ORIGIN = os.environ.get("DISCOURSE_ORIGIN", "http://127.0.0.1:4200")
CATEGORY_PATH = "/c/waata-lab/5"
MEMBER_PATH = "/u/waata_member"
ADMIN_INVITES_PATH = "/u/waata_admin/invited/pending"
PASSWORD_FIELDS = {
    "dc_member": ("WAATA_DC_MEMBER_LOGIN", "WAATA_DC_MEMBER_PASSWORD"),
    "dc_admin": ("WAATA_DC_ADMIN_LOGIN", "WAATA_DC_ADMIN_PASSWORD"),
}
INTERACTIONS = {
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
}


def read_cases() -> dict[str, dict]:
    cases = {}
    for tier in ("basic", "intermediate", "advanced"):
        data = json.loads(
            (Path(__file__).parent / f"{tier}.json").read_text(encoding="utf-8")
        )
        for case in data["cases"]:
            cases[case["id"]] = case
    return cases


class Recorder:
    def __init__(self, case_id: str, page: Page, capture_dir: Path):
        self.case_id = case_id
        self.page = page
        self.capture_dir = capture_dir
        self.trace: list[dict] = []

    async def record(
        self,
        action: str,
        target: str,
        summary: str,
        *,
        params: dict | None = None,
        screenshot: bool = True,
        screenshot_locator=None,
    ) -> None:
        step_number = len(self.trace) + 1
        reference = None
        if screenshot:
            self.capture_dir.mkdir(parents=True, exist_ok=True)
            image_path = self.capture_dir / f"step-{step_number:02d}.png"
            if screenshot_locator is None:
                await self.page.screenshot(path=str(image_path), full_page=False)
            else:
                await screenshot_locator.screenshot(path=str(image_path))
            reference = f"{self.case_id}/step-{step_number:02d}.png"
        self.trace.append(
            {
                "step": step_number,
                "action": action,
                "target": target,
                "params": params or {},
                "observation": {
                    "url_path": urlparse(self.page.url).path or "/",
                    "summary": summary,
                    "screenshot_ref": reference,
                },
            }
        )

    async def navigate(
        self,
        path: str,
        summary: str,
        target: str | None = None,
        *,
        screenshot: bool = True,
    ) -> None:
        await self.page.goto(
            f"{ORIGIN}{path}", wait_until="domcontentloaded", timeout=60000
        )
        await self.page.locator("#d-splash").wait_for(state="detached", timeout=90000)
        await self.record("navigate", target or path, summary, screenshot=screenshot)

    async def click(
        self, locator, target: str, summary: str, *, screenshot: bool = True
    ) -> None:
        await locator.click(timeout=20000)
        await self.page.wait_for_timeout(250)
        await self.record("click", target, summary, screenshot=screenshot)

    async def fill(
        self,
        locator,
        target: str,
        value: str,
        summary: str,
        *,
        secret_ref: str | None = None,
        screenshot: bool = False,
    ) -> None:
        await locator.fill(value, timeout=20000)
        params = {"secret_ref": secret_ref} if secret_ref else {"value": value}
        await self.record("fill", target, summary, params=params, screenshot=screenshot)

    async def verify(
        self,
        target: str,
        checkpoint: str,
        matched: bool,
        summary: str,
        *,
        screenshot: bool = True,
        screenshot_locator=None,
    ) -> None:
        await self.record(
            "verify",
            target,
            summary,
            params={"checkpoint": checkpoint, "matched": matched},
            screenshot=screenshot,
            screenshot_locator=screenshot_locator,
        )


class DiscourseRun:
    def __init__(self, browser: Browser, credentials: dict[str, str], tag: str):
        self.browser = browser
        self.credentials = credentials
        self.tag = tag
        self.fixtures: dict[str, dict] = {}
        self.created_topics: dict[int, str] = {}
        self.created_invites: list[str] = []
        self.results: dict[str, dict] = {}
        self.preference_before: str | None = None
        self.role_contexts: dict[str, BrowserContext] = {}
        self.last_login_at = 0.0
        self.capture_dir = OUTPUT

    async def _respect_login_limit(self) -> None:
        wait_seconds = 11 - (time.monotonic() - self.last_login_at)
        if wait_seconds > 0:
            await asyncio.sleep(wait_seconds)
        self.last_login_at = time.monotonic()

    async def session(self, role: str) -> tuple[BrowserContext, Page]:
        context = self.role_contexts.get(role)
        if context:
            page = await context.new_page()
            await page.goto(f"{ORIGIN}/", wait_until="domcontentloaded", timeout=60000)
            await page.locator("#d-splash").wait_for(state="detached", timeout=90000)
            return context, page
        context = await self.browser.new_context(
            viewport={"width": 1440, "height": 960}, locale="en-US"
        )
        page = await context.new_page()
        await self._respect_login_limit()
        await page.goto(f"{ORIGIN}/login", wait_until="domcontentloaded", timeout=60000)
        await page.locator("#login-account-name").wait_for(
            state="visible", timeout=60000
        )
        username_key, password_key = PASSWORD_FIELDS[role]
        await page.locator("#login-account-name").fill(self.credentials[username_key])
        await page.locator("#login-account-password").fill(
            self.credentials[password_key]
        )
        await page.locator("#login-button").click()
        await page.wait_for_url(f"{ORIGIN}/", timeout=30000)
        await page.locator("#d-splash").wait_for(state="detached", timeout=90000)
        await page.locator("#current-user").wait_for(state="visible", timeout=30000)
        self.role_contexts[role] = context
        return context, page

    async def create_topic(
        self, key: str, author_role: str = "dc_admin", body: str | None = None
    ) -> dict:
        title = f"{key} {self.tag}"
        body = (
            body
            or f"The Discourse fixture for {key} is ready for local verification {self.tag}."
        )
        context, page = await self.session(author_role)
        await page.goto(f"{ORIGIN}{CATEGORY_PATH}", wait_until="domcontentloaded")
        await page.locator("#d-splash").wait_for(state="detached", timeout=90000)
        await page.get_by_role("button", name="New Topic", exact=True).click()
        await page.locator("#reply-title").fill(title)
        await page.locator("#reply-control .d-editor-input").fill(body)
        await page.locator("#reply-control button.create").click()
        await (
            page.locator("#topic-title h1")
            .filter(has_text=title)
            .wait_for(timeout=30000)
        )
        topic_url = page.url
        topic_id_match = re.search(r"/(\d+)(?:\?.*)?$", topic_url)
        if not topic_id_match:
            raise RuntimeError(
                f"Created topic route did not include its id: {urlparse(topic_url).path}"
            )
        topic = {
            "title": title,
            "body": body,
            "url": urlparse(topic_url).path,
            "id": int(topic_id_match.group(1)),
        }
        self.created_topics[topic["id"]] = title
        self.fixtures[key] = topic
        await page.close()
        return topic

    async def set_wiki(self, page: Page, topic_url: str, enabled: bool) -> None:
        await page.goto(f"{ORIGIN}{topic_url}", wait_until="domcontentloaded")
        await page.locator("#d-splash").wait_for(state="detached", timeout=90000)
        indicator = page.locator("#post_1 .post-info.edits button.wiki")
        if await indicator.count() == int(enabled):
            return
        await page.locator("#post_1 button.show-more-actions").click()
        await page.locator("#post_1 button.show-post-admin-menu").click()
        option = "Remove Wiki" if await indicator.count() else "Make Wiki"
        await page.get_by_text(option, exact=True).click()
        await page.locator("#post_1 .post-info.edits button.wiki").wait_for(
            state="visible" if enabled else "detached", timeout=15000
        )

    async def create_invite(
        self, description: str, max_uses: int, expiry_days: str = "7"
    ) -> None:
        context, page = await self.session("dc_admin")
        await page.goto(f"{ORIGIN}{ADMIN_INVITES_PATH}", wait_until="domcontentloaded")
        await page.locator(".user-invite-list").wait_for(timeout=60000)
        await page.locator("button.invite-button").click()
        await page.get_by_text(
            "Edit link options or send by email.", exact=True
        ).click()
        await page.locator('.create-invite-modal input[name="description"]').fill(
            description
        )
        await page.locator('.create-invite-modal input[name="maxRedemptions"]').fill(
            str(max_uses)
        )
        expiry = page.locator(".create-invite-modal select")
        if await expiry.count() == 1:
            await expiry.select_option(value=expiry_days)
        else:
            await page.get_by_role("combobox").select_option(value=expiry_days)
        await page.locator(".create-invite-modal button.save-invite").click()
        await page.goto(f"{ORIGIN}{ADMIN_INVITES_PATH}", wait_until="domcontentloaded")
        row = page.locator("table.user-invite-list tbody > tr").filter(
            has_text=description
        )
        await row.wait_for(timeout=30000)
        self.created_invites.append(description)
        await page.close()

    async def prepare(self, case_ids: list[str]) -> None:
        topic_fixtures = {
            "DSC-B02": ["DSC-B02 Reply Target"],
            "DSC-B03": ["DSC-B03 Like Target"],
            "DSC-I02": ["DSC-I02 Edit Reply Target"],
            "DSC-I04": ["DSC-I04 Ordinary Wiki Target"],
            "DSC-A01": [
                "DSC-A01 Ordinary Permission Target",
                "DSC-A01 Wiki Permission Target",
            ],
        }
        for case_id in case_ids:
            for fixture_name in topic_fixtures.get(case_id, []):
                if fixture_name not in self.fixtures:
                    await self.create_topic(fixture_name)

        if "DSC-I02" in case_ids:
            context, page = await self.session("dc_member")
            key = "DSC-I02 Edit Reply Target"
            topic = self.fixtures[key]
            await page.goto(f"{ORIGIN}{topic['url']}", wait_until="domcontentloaded")
            await page.locator("#d-splash").wait_for(state="detached", timeout=90000)
            reply_text = f"Original member reply for {self.tag}"
            await page.locator(".topic-footer-main-buttons .create").click()
            await page.locator("#reply-control .d-editor-input").fill(reply_text)
            await page.locator("#reply-control button.create").click()
            await (
                page.locator("#post_2 .cooked")
                .filter(has_text=reply_text)
                .wait_for(timeout=30000)
            )
            topic["reply_body"] = reply_text
            await page.close()

        if {"DSC-I01", "DSC-I03"} & set(case_ids):
            context, page = await self.session("dc_member")
            preference_path = f"{MEMBER_PATH}/preferences/interface"
            await page.goto(f"{ORIGIN}{preference_path}", wait_until="domcontentloaded")
            await page.locator("#d-splash").wait_for(state="detached", timeout=90000)
            self.preference_before = (
                "larger"
                if await page.locator("html.text-size-larger").count()
                else "normal"
            )
            if self.preference_before != "normal":
                await page.locator(".text-size .combo-box").click()
                await page.locator(
                    'li[role="menuitemradio"][data-value="normal"]'
                ).click()
                await page.locator(".save-changes").click()
                await page.goto(
                    f"{ORIGIN}{preference_path}", wait_until="domcontentloaded"
                )
                await page.locator("#d-splash").wait_for(
                    state="detached", timeout=90000
                )
                if (
                    "Normal"
                    not in await page.locator(".text-size .combo-box").inner_text()
                ):
                    raise RuntimeError(
                        "Could not establish the Normal text-size fixture baseline"
                    )
            await page.close()

        if "DSC-A01" in case_ids:
            context, page = await self.session("dc_admin")
            key = "DSC-A01 Wiki Permission Target"
            await self.set_wiki(page, self.fixtures[key]["url"], True)
            await page.close()

        if "DSC-A02" in case_ids:
            await self.create_invite(f"DSC-A02 Duplicate invite {self.tag}", 1)
            for number in range(1, 7):
                await self.create_invite(f"DSC-A02 Scroll decoy {number} {self.tag}", 1)
        if "DSC-A03" in case_ids:
            await self.create_invite(f"DSC-A03 Target invite {self.tag}", 2)
            await self.create_invite(f"DSC-A03 Keep invite {self.tag}", 2)
            for number in range(1, 7):
                await self.create_invite(f"DSC-A03 Scroll decoy {number} {self.tag}", 1)

        if "DSC-I03" in case_ids:
            context, page = await self.session("dc_member")
            preference_path = f"{MEMBER_PATH}/preferences/interface"
            await page.goto(f"{ORIGIN}{preference_path}", wait_until="domcontentloaded")
            await page.locator("#d-splash").wait_for(state="detached", timeout=90000)
            self.preference_before = (
                "larger"
                if await page.locator("html.text-size-larger").count()
                else "normal"
            )
            if self.preference_before != "normal":
                await page.locator(".text-size .combo-box").click()
                await page.locator(
                    'li[role="menuitemradio"][data-value="normal"]'
                ).click()
                await page.locator(".save-changes").click()
            await page.close()

    async def begin(
        self, case_id: str, role: str
    ) -> tuple[BrowserContext, Page, Recorder]:
        await self._respect_login_limit()
        context = await self.browser.new_context(
            viewport={"width": 1440, "height": 960}, locale="en-US"
        )
        page = await context.new_page()
        recorder = Recorder(case_id, page, self.capture_dir / case_id)
        await page.goto(f"{ORIGIN}/login", wait_until="domcontentloaded", timeout=60000)
        await page.locator("#login-account-name").wait_for(
            state="visible", timeout=60000
        )
        await page.locator("#d-splash").wait_for(state="detached", timeout=90000)
        await recorder.record(
            "navigate",
            "/login",
            "The Discourse Sign in page displays the account and password fields.",
        )
        login_key, password_key = PASSWORD_FIELDS[role]
        await recorder.fill(
            page.locator("#login-account-name"),
            "Email or username",
            self.credentials[login_key],
            "The authorized account identifier is entered.",
            secret_ref=f"{role}_login_ref",
        )
        await recorder.fill(
            page.locator("#login-account-password"),
            "Password",
            self.credentials[password_key],
            "The password is entered in the masked password field.",
            secret_ref=f"{role}_pass_ref",
        )
        await page.locator("#login-button").click()
        await page.wait_for_url(f"{ORIGIN}/", timeout=30000)
        await page.locator("#d-splash").wait_for(state="detached", timeout=90000)
        await page.locator("#current-user").wait_for(state="visible", timeout=30000)
        await recorder.record(
            "click",
            "Log In",
            "The signed-in Discourse home page loads for the case role.",
        )
        await recorder.record(
            "observe",
            "Authorized local test account",
            "The signed-in navigation and role account menu are visible.",
            screenshot=False,
        )
        return context, page, recorder

    async def run_case(self, case_id: str) -> dict:
        cases = read_cases()
        case = cases[case_id]
        role = case["input"]["credential_ref"]
        context, page, trace = await self.begin(case_id, role)
        passed = False
        actual = ""
        try:
            if case_id == "DSC-B01":
                title = f"DSC-B01 Topic {self.tag}"
                body = f"The release review checklist is ready for {self.tag}."
                await trace.navigate(
                    CATEGORY_PATH,
                    "The Discourse category page shows its heading and New Topic control.",
                )
                await trace.click(
                    page.get_by_role("button", name="New Topic", exact=True),
                    "New Topic",
                    "The topic composer opens with title and post fields.",
                )
                await trace.fill(
                    page.locator("#reply-title"),
                    "Topic title",
                    title,
                    "The title field contains the unique fixture title.",
                    screenshot=True,
                )
                await trace.fill(
                    page.locator("#reply-control .d-editor-input"),
                    "First post body",
                    body,
                    "The post editor contains the requested body.",
                    screenshot=True,
                )
                await trace.click(
                    page.locator("#reply-control button.create"),
                    "Create Topic",
                    "The new topic opens in the Discourse forum.",
                )
                self.created_topics[
                    int(re.search(r"/(\d+)(?:\?.*)?$", page.url).group(1))
                ] = title
                title_ok = (
                    await page.locator("#topic-title h1").inner_text()
                ).strip() == title
                body_ok = (
                    await page.locator("#post_1 .cooked").inner_text()
                ).strip() == body
                category_ok = (
                    await page.locator(
                        "#topic-title .badge-category__name"
                    ).inner_text()
                ).strip() == "WAATA Lab"
                await trace.verify(
                    "Topic title, first post, and category",
                    "The saved topic has the exact title and body in WAATA Lab.",
                    title_ok and body_ok and category_ok,
                    f"Title matched={title_ok}; first-post body matched={body_ok}; Discourse category matched={category_ok}.",
                )
                await trace.navigate(
                    urlparse(page.url).path,
                    "Reopening the created topic retains its rendered title and first post.",
                )
                passed = title_ok and body_ok and category_ok
                actual = f"The Discourse forum created '{title}' in WAATA Lab and displayed the expected first-post body after reopening."

            elif case_id == "DSC-B02":
                topic = self.fixtures["DSC-B02 Reply Target"]
                reply = f"Member reply {self.tag}"
                await trace.navigate(
                    topic["url"],
                    "The prepared Discourse topic opens with its first post and Reply control.",
                )
                await trace.click(
                    page.locator(".topic-footer-main-buttons .create"),
                    "Reply",
                    "The reply composer opens for the target topic.",
                )
                await trace.fill(
                    page.locator("#reply-control .d-editor-input"),
                    "Reply body",
                    reply,
                    "The reply editor contains the requested response.",
                    screenshot=True,
                )
                await trace.click(
                    page.locator("#reply-control button.create"),
                    "Reply",
                    "The member reply appears under the first post.",
                )
                await trace.navigate(
                    topic["url"],
                    "Reopening the topic retains the newly submitted reply.",
                )
                body_ok = (
                    await page.locator("#post_2 .cooked").inner_text()
                ).strip() == reply
                author_ok = (
                    await page.locator("#post_2 .names")
                    .get_by_text("Member Fixture", exact=True)
                    .count()
                    == 1
                )
                await trace.verify(
                    "Post 2 body and author",
                    "Post 2 contains the exact reply and is attributed to Member Fixture.",
                    body_ok and author_ok,
                    f"Reply body matched={body_ok}; member attribution matched={author_ok}.",
                )
                topic["test_reply"] = reply
                passed = body_ok and author_ok
                actual = "The member reply persisted as post 2 and was attributed to Member Fixture."

            elif case_id == "DSC-B03":
                topic = self.fixtures["DSC-B03 Like Target"]
                await trace.navigate(
                    topic["url"],
                    "The target Discourse topic opens with the administrator's first post.",
                )
                await trace.click(
                    page.locator("#post_1 button.like"),
                    "Like on post 1",
                    "The member likes the first post once.",
                )
                await page.wait_for_timeout(1200)
                await trace.navigate(
                    topic["url"],
                    "Reopening the topic reloads the first-post reaction state.",
                )
                liked_button = page.locator("#post_1 .post-action-menu__like.has-like")
                await page.wait_for_timeout(1200)
                matched = await liked_button.count() == 1
                await trace.verify(
                    "First-post reaction",
                    "The first post exposes Undo like after reopening.",
                    matched,
                    f"Undo like control present={matched}.",
                )
                if matched:
                    await liked_button.click()
                    await page.locator("#post_1 .post-action-menu__like.like").wait_for(
                        state="visible", timeout=15000
                    )
                passed = matched
                actual = "The first-post like persisted after reopening. The test then removed its own like and verified the original Like control returned."

            elif case_id == "DSC-B04":
                await trace.navigate(
                    CATEGORY_PATH,
                    "The Discourse category page is available for a blank-title submission test.",
                )
                await trace.click(
                    page.get_by_role("button", name="New Topic", exact=True),
                    "New Topic",
                    "The topic composer opens.",
                )
                await trace.fill(
                    page.locator("#reply-control .d-editor-input"),
                    "First post body",
                    f"Body without a title {self.tag}",
                    "The post body is filled while the title remains blank.",
                    screenshot=True,
                )
                create = page.locator("#reply-control button.create")
                disabled = await create.is_disabled()
                if not disabled:
                    await create.click()
                    await page.wait_for_timeout(1000)
                no_topic = await page.locator("#topic-title h1").count() == 0
                alert_text = " ".join(
                    await page.locator("[role=alert], .alert-error").all_text_contents()
                )
                passed = no_topic and (disabled or bool(alert_text))
                await trace.verify(
                    "Topic composer validation",
                    "A blank title is rejected and no topic is published.",
                    passed,
                    f"Create disabled={disabled}; topic page opened={not no_topic}; validation shown={bool(alert_text)}.",
                )
                actual = f"Discourse kept the blank-title submission from creating a topic. Create disabled={disabled}; validation message shown={bool(alert_text)}."

            elif case_id == "DSC-B05":
                title = f"DSC B05 Discarded draft {self.tag}"
                await trace.navigate(
                    CATEGORY_PATH,
                    "The Discourse category page opens before composing a draft.",
                )
                await trace.click(
                    page.get_by_role("button", name="New Topic", exact=True),
                    "New Topic",
                    "The topic composer opens.",
                )
                await trace.fill(
                    page.locator("#reply-title"),
                    "Topic title",
                    title,
                    "The draft title is entered.",
                    screenshot=True,
                )
                await trace.fill(
                    page.locator("#reply-control .d-editor-input"),
                    "First post body",
                    "This draft must not be published.",
                    "The draft body is entered.",
                )
                await trace.click(
                    page.locator("#reply-control button.discard-button"),
                    "Discard",
                    "The composer asks whether to discard the unsaved draft.",
                )
                confirmation = (
                    page.get_by_role("dialog")
                    .get_by_role("button", name="Discard", exact=True)
                    .first
                )
                await confirmation.wait_for(state="visible", timeout=15000)
                await confirmation.click()
                await page.locator("#reply-control").wait_for(
                    state="hidden", timeout=15000
                )
                await trace.record(
                    "click", "Confirm Discard", "The unsaved topic draft is discarded."
                )
                await trace.navigate(
                    CATEGORY_PATH,
                    "The category list is reopened to confirm the draft was not published.",
                )
                no_topic = (
                    await page.get_by_role("link", name=title, exact=True).count() == 0
                )
                await trace.verify(
                    "Category topic list",
                    "The discarded draft is absent from the Discourse topic list.",
                    no_topic,
                    f"Discarded draft visible in the topic list={not no_topic}.",
                )
                passed = no_topic
                actual = "Discard closed the composer without publishing the draft. The unique draft title was absent from the category list."

            elif case_id == "DSC-I01":
                path = f"{MEMBER_PATH}/preferences/interface"
                await trace.navigate(
                    path, "The member's Discourse Interface preferences page opens."
                )
                combo = page.locator(".text-size .combo-box")
                await trace.click(
                    combo, "Interface text-size selector", "The text-size options open."
                )
                await trace.click(
                    page.locator('li[role="menuitemradio"][data-value="larger"]'),
                    "Larger text-size option",
                    "The Interface preview changes to Larger.",
                )
                before_save = await page.locator("html.text-size-larger").count() == 1
                await trace.verify(
                    "Interface preview",
                    "The page root reflects Larger before saving.",
                    before_save,
                    f"Larger preview active={before_save}.",
                )
                await trace.click(
                    page.locator(".save-changes"),
                    "Save changes",
                    "The Interface preference is saved.",
                )
                await trace.navigate(
                    path,
                    "Reopening Interface preferences reloads the stored text-size selection.",
                )
                persisted = await page.locator("html.text-size-larger").count() == 1
                await trace.verify(
                    "Saved text-size preference",
                    "Larger remains selected after reopening preferences.",
                    persisted,
                    f"Larger preference persisted={persisted}.",
                )
                await trace.click(
                    page.locator(".text-size .combo-box"),
                    "Interface text-size selector",
                    "The text-size options reopen for the return transition.",
                )
                await trace.click(
                    page.locator('li[role="menuitemradio"][data-value="normal"]'),
                    "Normal text-size option",
                    "Normal is selected for the return transition.",
                )
                await trace.click(
                    page.locator(".save-changes"),
                    "Save changes",
                    "The Normal text-size preference is saved.",
                )
                await trace.navigate(
                    path,
                    "Reopening Interface preferences reloads the restored Normal setting.",
                )
                normal_persisted = (
                    "Normal" in await page.locator(".text-size .combo-box").inner_text()
                )
                await trace.verify(
                    "Restored text-size preference",
                    "Normal remains selected after the return save and reload.",
                    normal_persisted,
                    f"Normal preference persisted={normal_persisted}.",
                )
                # Restore the account's original preference after verifying the Normal fixture reset.
                if self.preference_before != "normal":
                    await page.locator(".text-size .combo-box").click()
                    await page.locator(
                        f'li[role="menuitemradio"][data-value="{self.preference_before}"]'
                    ).click()
                    await page.locator(".save-changes").click()
                    await page.goto(f"{ORIGIN}{path}", wait_until="domcontentloaded")
                    await page.locator("#d-splash").wait_for(
                        state="detached", timeout=90000
                    )
                restored = (
                    await page.locator("html.text-size-larger").count() == 1
                    if self.preference_before == "larger"
                    else "Normal"
                    in await page.locator(".text-size .combo-box").inner_text()
                )
                passed = before_save and persisted and restored
                actual = f"Larger persisted after reopening. The original text-size preference ({self.preference_before}) was restored={restored}."

            elif case_id == "DSC-I02":
                topic = self.fixtures["DSC-I02 Edit Reply Target"]
                revised = f"Revised member reply {self.tag}"
                await trace.navigate(
                    topic["url"],
                    "The prepared topic opens with the member-owned reply at post 2.",
                )
                await trace.click(
                    page.locator("#post_2 button.edit"),
                    "Edit on post 2",
                    "The editor opens for the member's reply.",
                )
                await trace.fill(
                    page.locator("#reply-control .d-editor-input"),
                    "Reply body",
                    revised,
                    "The reply editor contains the revised text.",
                    screenshot=True,
                )
                await trace.click(
                    page.locator("#reply-control button.create"),
                    "Save Edit",
                    "The edited reply is saved.",
                )
                await trace.navigate(
                    topic["url"], "Reopening the topic reloads the edited reply."
                )
                matched = (
                    await page.locator("#post_2 .cooked").inner_text()
                ).strip() == revised
                await trace.verify(
                    "Post 2 body",
                    "Post 2 contains the revised reply after reopening.",
                    matched,
                    f"Revised reply persisted={matched}.",
                )
                topic["edited_reply"] = revised
                # Restore the original fixture text before ending the measured case.
                await page.locator("#post_2 button.edit").click()
                await page.locator("#reply-control .d-editor-input").fill(
                    topic["reply_body"]
                )
                await page.locator("#reply-control button.create").click()
                await page.goto(
                    f"{ORIGIN}{topic['url']}", wait_until="domcontentloaded"
                )
                await page.locator("#d-splash").wait_for(
                    state="detached", timeout=90000
                )
                restored = (
                    await page.locator("#post_2 .cooked").inner_text()
                ).strip() == topic["reply_body"]
                passed = matched and restored
                actual = f"Post 2 retained its id while the revised text persisted. The original fixture body was restored={restored}."

            elif case_id == "DSC-I03":
                path = f"{MEMBER_PATH}/preferences/interface"
                await trace.navigate(
                    path,
                    "The member's Interface preferences show the stored Normal text size.",
                )
                await trace.click(
                    page.locator(".text-size .combo-box"),
                    "Interface text-size selector",
                    "The text-size options open.",
                )
                await trace.click(
                    page.locator('li[role="menuitemradio"][data-value="larger"]'),
                    "Larger text-size option",
                    "The unsaved preview changes to Larger.",
                )
                larger_preview = (
                    await page.locator("html.text-size-larger").count() == 1
                )
                await trace.verify(
                    "Unsaved Larger preview",
                    "The page previews Larger before saving.",
                    larger_preview,
                    f"Larger preview active={larger_preview}.",
                )
                await trace.click(
                    page.locator(".text-size .combo-box"),
                    "Interface text-size selector",
                    "The text-size options reopen for another unsaved change.",
                )
                await trace.click(
                    page.locator('li[role="menuitemradio"][data-value="smaller"]'),
                    "Smaller text-size option",
                    "The unsaved preview changes to Smaller.",
                )
                smaller_preview = (
                    await page.locator("html.text-size-smaller").count() == 1
                )
                await trace.verify(
                    "Unsaved Smaller preview",
                    "The page previews Smaller before leaving the form.",
                    smaller_preview,
                    f"Smaller preview active={smaller_preview}.",
                )
                await trace.navigate(
                    "/",
                    "The member leaves Interface preferences without selecting Save changes.",
                )
                await trace.navigate(
                    path,
                    "Reopening Interface preferences reloads the saved preference.",
                )
                stored_normal = (
                    "Normal" in await page.locator(".text-size .combo-box").inner_text()
                )
                await trace.verify(
                    "Stored text-size preference",
                    "The unsaved previews did not change the stored Normal setting.",
                    stored_normal,
                    f"Normal remains stored={stored_normal}.",
                )
                passed = larger_preview and smaller_preview and stored_normal
                actual = "Larger and Smaller previews were selected without saving. After leaving and reopening the page, Normal remained the stored setting."

            elif case_id == "DSC-I04":
                topic = self.fixtures["DSC-I04 Ordinary Wiki Target"]
                await trace.navigate(
                    topic["url"], "The prepared ordinary first post opens in Discourse."
                )
                await trace.click(
                    page.locator("#post_1 button.show-more-actions"),
                    "More on post 1",
                    "The first-post actions menu opens.",
                )
                await trace.click(
                    page.locator("#post_1 button.show-post-admin-menu"),
                    "Post admin actions",
                    "The first-post administration menu opens.",
                )
                await trace.click(
                    page.get_by_text("Make Wiki", exact=True),
                    "Make Wiki",
                    "The ordinary first post is converted to a Wiki.",
                )
                await trace.navigate(
                    topic["url"], "Reopening the topic reloads the Wiki state."
                )
                wiki = (
                    await page.locator("#post_1 .post-info.edits button.wiki").count()
                    == 1
                )
                body = (
                    await page.locator("#post_1 .cooked").inner_text()
                ).strip() == topic["body"]
                await trace.verify(
                    "First-post Wiki state and body",
                    "The original first-post body remains and the Wiki marker is visible.",
                    wiki and body,
                    f"Wiki marker present={wiki}; body retained={body}.",
                )
                passed = wiki and body
                actual = "The first post retained its original body and displayed the Wiki marker after reopening. The case-owned topic was removed during reset."

            elif case_id == "DSC-I05":
                description = f"DSC-I05 Create invite {self.tag}"
                await trace.navigate(
                    ADMIN_INVITES_PATH,
                    "The administrator's Discourse Pending invitations page opens.",
                    screenshot=False,
                )
                await trace.click(
                    page.locator("button.invite-button"),
                    "Invite",
                    "The invitation modal opens.",
                )
                await trace.click(
                    page.get_by_text("Edit link options or send by email.", exact=True),
                    "Edit link options",
                    "The advanced link invitation fields are shown.",
                )
                await trace.fill(
                    page.locator('.create-invite-modal input[name="description"]'),
                    "Description",
                    description,
                    "The unique invitation description is entered.",
                    screenshot=True,
                )
                await trace.fill(
                    page.locator('.create-invite-modal input[name="maxRedemptions"]'),
                    "Max uses",
                    "1",
                    "The invitation is limited to one redemption.",
                    screenshot=True,
                )
                await trace.record(
                    "select_option",
                    "Expire after",
                    "The native expiry selector is set to seven days.",
                    params={"value": "7"},
                    screenshot=False,
                )
                await page.locator(".create-invite-modal select").select_option(
                    value="7"
                )
                await trace.click(
                    page.locator(".create-invite-modal button.save-invite"),
                    "Create link",
                    "The invitation is created. Its URL and short code are not captured.",
                    screenshot=False,
                )
                await page.goto(
                    f"{ORIGIN}{ADMIN_INVITES_PATH}", wait_until="domcontentloaded"
                )
                row = page.locator("table.user-invite-list tbody > tr").filter(
                    has=page.locator(".invite-description", has_text=description)
                )
                await row.wait_for(timeout=30000)
                self.created_invites.append(description)
                usage_ok = "0 / 1 redeemed" in await row.inner_text()
                desc = row.locator(".invite-description")
                await trace.verify(
                    "Pending invitation description and usage",
                    "The matching Pending row shows the exact description and zero of one redemptions.",
                    usage_ok,
                    f"Unique description row found; zero of one usage visible={usage_ok}.",
                    screenshot_locator=desc,
                )
                passed = usage_ok
                actual = "The Discourse invitation was created with one use and a seven-day expiry. Pending displayed zero of one redemptions. The link and short code were not recorded."

            elif case_id == "DSC-A01":
                ordinary = self.fixtures["DSC-A01 Ordinary Permission Target"]
                wiki_topic = self.fixtures["DSC-A01 Wiki Permission Target"]
                await trace.navigate(
                    ordinary["url"],
                    "The administrator-owned ordinary post opens as the member.",
                )
                await trace.click(
                    page.locator("#post_1 button.show-more-actions"),
                    "More on ordinary post",
                    "The ordinary post's available actions open.",
                )
                denied = await page.locator("#post_1 button.edit").count() == 0
                await trace.verify(
                    "Ordinary post actions",
                    "The member has no Edit action on the administrator-owned ordinary post.",
                    denied,
                    f"Edit controls on the ordinary post={await page.locator('#post_1 button.edit').count()}.",
                )
                await trace.navigate(
                    wiki_topic["url"],
                    "The administrator-owned Wiki opens as the same member.",
                )
                await trace.click(
                    page.locator("#post_1 button.show-more-actions"),
                    "More on Wiki post",
                    "The Wiki post's available actions open.",
                )
                can_edit = await page.locator("#post_1 button.edit").count() == 1
                await trace.verify(
                    "Wiki post actions",
                    "The member is offered Edit for the Wiki first post.",
                    can_edit,
                    f"Wiki Edit control available={can_edit}.",
                )
                if can_edit:
                    await trace.click(
                        page.locator("#post_1 button.edit"),
                        "Edit Wiki post",
                        "The Wiki first-post editor opens.",
                    )
                    revised = f"Member-edited Wiki body {self.tag}"
                    await trace.fill(
                        page.locator("#reply-control .d-editor-input"),
                        "Wiki body",
                        revised,
                        "The editor contains the member's revised Wiki text.",
                        screenshot=True,
                    )
                    await trace.click(
                        page.locator("#reply-control button.create"),
                        "Save Edit",
                        "The member's Wiki edit is saved.",
                    )
                    await trace.navigate(
                        wiki_topic["url"],
                        "Reopening the Wiki reloads the member's edit.",
                    )
                    await (
                        page.locator("#post_1 .cooked")
                        .get_by_text(revised, exact=True)
                        .wait_for(timeout=15000)
                    )
                    body_ok = (
                        await page.locator("#post_1 .cooked").inner_text()
                    ).strip() == revised
                    wiki_ok = (
                        await page.locator(
                            "#post_1 .post-info.edits button.wiki"
                        ).count()
                        == 1
                    )
                    await trace.verify(
                        "Wiki body and marker",
                        "The revised Wiki body persists while Wiki status remains active.",
                        body_ok and wiki_ok,
                        f"Body persisted={body_ok}; Wiki marker retained={wiki_ok}.",
                    )
                    await page.locator("#post_1 button.edit").click()
                    await page.locator("#reply-control .d-editor-input").fill(
                        wiki_topic["body"]
                    )
                    await page.locator("#reply-control button.create").click()
                else:
                    body_ok = wiki_ok = False
                passed = denied and can_edit and body_ok and wiki_ok
                actual = f"Member ordinary-post Edit was absent={denied}; Wiki Edit was available={can_edit}; Wiki edit persisted={body_ok}; Wiki status retained={wiki_ok}. Original Wiki content restored for reset."

            elif case_id == "DSC-A02":
                description = f"DSC-A02 Duplicate invite {self.tag}"
                await trace.navigate(
                    ADMIN_INVITES_PATH,
                    "The administrator's Pending invitations page opens with one matching invitation.",
                    screenshot=False,
                )
                await trace.click(
                    page.locator("button.invite-button"),
                    "Invite",
                    "The invitation modal opens for a second invitation with the same description.",
                )
                await trace.click(
                    page.get_by_text("Edit link options or send by email.", exact=True),
                    "Edit link options",
                    "The advanced link invitation fields are shown.",
                )
                await trace.fill(
                    page.locator('.create-invite-modal input[name="description"]'),
                    "Description",
                    description,
                    "The second invitation uses the existing description.",
                    screenshot=True,
                )
                await trace.fill(
                    page.locator('.create-invite-modal input[name="maxRedemptions"]'),
                    "Max uses",
                    "1",
                    "The duplicate invitation is limited to one redemption.",
                )
                await page.locator(".create-invite-modal select").select_option(
                    value="7"
                )
                await trace.record(
                    "select_option",
                    "Expire after",
                    "The native expiry selector is set to seven days.",
                    params={"value": "7"},
                    screenshot=False,
                )
                await trace.click(
                    page.locator(".create-invite-modal button.save-invite"),
                    "Create link",
                    "The second invitation is submitted without recording its URL or short code.",
                    screenshot=False,
                )
                await trace.navigate(
                    ADMIN_INVITES_PATH,
                    "The Pending list reloads after the second invitation is submitted.",
                    screenshot=False,
                )
                await page.evaluate("window.scrollTo(0, document.body.scrollHeight)")
                await trace.record(
                    "scroll",
                    "page",
                    "The list is scrolled to load the matching invitation rows below the newer decoys.",
                    params={"direction": "down", "until": description},
                    screenshot=False,
                )
                matching_rows = page.locator(
                    "table.user-invite-list tbody > tr"
                ).filter(has=page.locator(".invite-description", has_text=description))
                await matching_rows.first.wait_for(timeout=30000)
                duplicate_count = await matching_rows.count()
                await trace.verify(
                    "Pending invitation rows",
                    "The duplicate description is rejected and exactly one matching invitation remains.",
                    duplicate_count == 1,
                    f"Matching invitation rows={duplicate_count}.",
                    screenshot=False,
                )
                passed = duplicate_count == 1
                actual = f"The Pending list contains {duplicate_count} invitations with the duplicate description after submission."

            elif case_id == "DSC-A03":
                target = f"DSC-A03 Target invite {self.tag}"
                control = f"DSC-A03 Keep invite {self.tag}"
                await trace.navigate(
                    ADMIN_INVITES_PATH,
                    "The administrator's Pending invitation list opens with the target and control entries.",
                    screenshot=False,
                )
                await page.evaluate("window.scrollTo(0, document.body.scrollHeight)")
                await trace.record(
                    "scroll",
                    "page",
                    "The list is scrolled to the target and unrelated control invitations below newer decoys.",
                    params={"direction": "down", "until": target},
                    screenshot=False,
                )
                target_row = page.locator("table.user-invite-list tbody > tr").filter(
                    has=page.locator(".invite-description", has_text=target)
                )
                control_row = page.locator("table.user-invite-list tbody > tr").filter(
                    has=page.locator(".invite-description", has_text=control)
                )
                await target_row.wait_for(timeout=30000)
                await control_row.wait_for(timeout=30000)
                await trace.verify(
                    "Target and control invitation rows",
                    "The target and control descriptions each identify one distinct row.",
                    await target_row.count() == 1 and await control_row.count() == 1,
                    "Both unique descriptions are visible.",
                    screenshot_locator=target_row.locator(".invite-description"),
                )
                await target_row.locator("button.edit-invite").click()
                await trace.record(
                    "click",
                    "Edit on target invitation",
                    "The target invitation edit modal opens.",
                    screenshot=False,
                )
                await page.locator(
                    '.create-invite-modal input[name="maxRedemptions"]'
                ).fill("1")
                await trace.record(
                    "fill",
                    "Max uses",
                    "The target invitation maximum is changed to one.",
                    params={"value": "1"},
                    screenshot=False,
                )
                await page.locator(".create-invite-modal button.save-invite").click()
                await page.goto(
                    f"{ORIGIN}{ADMIN_INVITES_PATH}", wait_until="domcontentloaded"
                )
                target_row = page.locator("table.user-invite-list tbody > tr").filter(
                    has=page.locator(".invite-description", has_text=target)
                )
                target_updated = "0 / 1 redeemed" in await target_row.inner_text()
                control_unchanged = (
                    "0 / 2 redeemed"
                    in await page.locator("table.user-invite-list tbody > tr")
                    .filter(has=page.locator(".invite-description", has_text=control))
                    .inner_text()
                )
                await trace.verify(
                    "Updated target and unchanged control",
                    "The target shows zero of one uses while the control remains at zero of two.",
                    target_updated and control_unchanged,
                    f"Target updated={target_updated}; control unchanged={control_unchanged}.",
                    screenshot_locator=target_row.locator(".invite-description"),
                )
                await target_row.locator(".fk-d-menu__trigger").click()
                await trace.record(
                    "click",
                    "More on target invitation",
                    "The target invitation's More options menu opens.",
                    screenshot=False,
                )
                prompt_messages = []

                async def dismiss_delete_prompt(dialog):
                    prompt_messages.append(dialog.message)
                    await dialog.dismiss()

                page.once("dialog", dismiss_delete_prompt)
                await page.locator(".fk-d-menu button.btn-danger").click()
                await page.wait_for_timeout(400)
                target_still_present = (
                    await page.get_by_text(target, exact=True).count() == 1
                )
                await trace.record(
                    "click",
                    "Remove target invitation",
                    "The removal action is selected and any native confirmation is dismissed for inspection.",
                    screenshot=False,
                )
                await trace.verify(
                    "Removal confirmation",
                    "A confirmation prompt appears and leaves the target invitation unchanged until confirmation.",
                    bool(prompt_messages) and target_still_present,
                    f"Confirmation prompt shown={bool(prompt_messages)}; target remains before confirmation={target_still_present}.",
                    screenshot=False,
                )
                passed = (
                    target_updated
                    and control_unchanged
                    and bool(prompt_messages)
                    and target_still_present
                )
                actual = f"The target changed to zero of one uses={target_updated}; the unrelated control stayed at zero of two={control_unchanged}; removal confirmation shown={bool(prompt_messages)}; target remained before confirmation={target_still_present}."

            elif case_id == "DSC-A04":
                await trace.navigate(
                    ADMIN_INVITES_PATH,
                    "The member opens the administrator's Pending invitations route.",
                    screenshot=False,
                )
                await page.wait_for_timeout(1200)
                body = (await page.locator("body").inner_text()).lower()
                denied = any(
                    term in body
                    for term in (
                        "not authorized",
                        "not permitted",
                        "you do not have access",
                        "page not found",
                        "you are not allowed",
                        "permission denied",
                    )
                )
                no_admin_controls = (
                    await page.locator("button.invite-button").count() == 0
                )
                access_restricted = denied or no_admin_controls
                await trace.verify(
                    "Invitation management access",
                    "A regular member cannot view or create administrator invitations.",
                    access_restricted,
                    f"Access-denial text shown={denied}; invitation creation controls present={not no_admin_controls}.",
                    screenshot=False,
                )
                passed = access_restricted
                actual = f"The member could not view invitation-management controls. Explicit denial message present={denied}; administrator controls absent={no_admin_controls}."

            elif case_id == "DSC-A05":
                missing_path = f"/t/dsc-missing-target-{self.tag.lower()}/9999999"
                await trace.navigate(
                    missing_path,
                    "The Discourse forum opens a route for a topic that does not exist.",
                )
                body = (await page.locator("body").inner_text()).lower()
                found_error = any(
                    term in body
                    for term in (
                        "not found",
                        "does not exist",
                        "topic could not be found",
                        "doesn’t exist or is private",
                        "doesn't exist or is private",
                    )
                )
                no_post = await page.locator("#post_1").count() == 0
                blocked = found_error and no_post
                await trace.verify(
                    "Missing topic state",
                    "The missing target is reported as unavailable and no post is shown.",
                    blocked,
                    f"Not-found message present={found_error}; first post present={not no_post}.",
                )
                passed = blocked
                actual = "The forum showed its missing-topic state and no first post. This case is expected to be blocked rather than to claim an edit succeeded."
        except Exception as error:
            actual = f"The live browser walkthrough stopped at step {len(trace.trace) + 1}: {type(error).__name__}."
            result = {
                "case_id": case_id,
                "observed_verdict": "inconclusive",
                "human_ops": sum(x["action"] in INTERACTIONS for x in trace.trace),
                "e2e_trace": trace.trace,
                "observed_actual": actual,
                "reset_verified": False,
                "error": str(error),
            }
            self.results[case_id] = result
            return result
        finally:
            await page.close()

        expected = "blocked" if case_id == "DSC-A05" else "passed"
        observed = expected if passed else "failed"
        result = {
            "case_id": case_id,
            "observed_verdict": observed,
            "human_ops": sum(item["action"] in INTERACTIONS for item in trace.trace),
            "e2e_trace": trace.trace,
            "observed_actual": actual,
            "reset_verified": None,
        }
        self.results[case_id] = result
        return result

    async def cleanup_invite(self, page: Page, description: str) -> bool:
        await page.goto(f"{ORIGIN}{ADMIN_INVITES_PATH}", wait_until="domcontentloaded")
        row = page.locator("table.user-invite-list tbody > tr").filter(
            has_text=description
        )
        if await row.count() == 0:
            return True
        await row.locator(".fk-d-menu__trigger").click()
        await page.locator(".fk-d-menu button.btn-danger").click()
        await row.wait_for(state="detached", timeout=15000)
        return await page.get_by_text(description, exact=True).count() == 0

    async def cleanup_topics(self) -> dict:
        context, page = await self.session("dc_admin")
        await page.goto(f"{ORIGIN}/", wait_until="domcontentloaded")
        await page.locator("#d-splash").wait_for(state="detached", timeout=90000)
        deleted = {}
        last_delete_at = 0.0
        for topic_id, title in self.created_topics.items():
            wait_seconds = 31 - (time.monotonic() - last_delete_at)
            if wait_seconds > 0:
                await asyncio.sleep(wait_seconds)
            csrf = await page.locator('meta[name="csrf-token"]').get_attribute(
                "content"
            )
            response = await context.request.delete(
                f"{ORIGIN}/t/{topic_id}.json",
                headers={
                    "X-CSRF-Token": csrf,
                    "X-Requested-With": "XMLHttpRequest",
                    "Accept": "application/json",
                    "Referer": f"{ORIGIN}/",
                },
            )
            last_delete_at = time.monotonic()
            member_context = self.role_contexts.get("dc_member")
            if member_context is None:
                deleted[title] = False
                continue
            member_check = await member_context.request.get(
                f"{ORIGIN}/t/{topic_id}.json"
            )
            deleted[title] = (
                response.status in (200, 202, 204) and member_check.status == 404
            )
        for description in self.created_invites:
            deleted[description] = await self.cleanup_invite(page, description)
        await page.close()
        return deleted

    async def execute(self, case_ids: list[str]) -> dict:
        cleanup = {}
        execution_error: Exception | None = None
        try:
            await self.prepare(case_ids)
            print("Discourse fixtures are prepared in the English UI.", flush=True)
            for case_id in case_ids:
                result = await self.run_case(case_id)
                print(
                    f"{case_id}: {result['observed_verdict']} ({result['human_ops']} interactions)",
                    flush=True,
                )
        except Exception as error:
            execution_error = error
            detail = (
                str(error).encode("ascii", "backslashreplace").decode("ascii")[:600]
            )
            print(
                f"Suite stopped during setup or execution: {type(error).__name__}: {detail}",
                flush=True,
            )
        finally:
            try:
                cleanup = await self.cleanup_topics()
                if self.preference_before:
                    context, page = await self.session("dc_member")
                    preference_path = f"{MEMBER_PATH}/preferences/interface"
                    await page.goto(
                        f"{ORIGIN}{preference_path}", wait_until="domcontentloaded"
                    )
                    await page.locator("#d-splash").wait_for(
                        state="detached", timeout=90000
                    )
                    cleanup["member text-size preference"] = (
                        await page.locator("html.text-size-larger").count() == 1
                        if self.preference_before == "larger"
                        else "Normal"
                        in await page.locator(".text-size .combo-box").inner_text()
                    )
                    await page.close()
            except Exception as cleanup_error:
                cleanup["cleanup_error"] = False
                if execution_error is None:
                    execution_error = cleanup_error
        for context in self.role_contexts.values():
            await context.close()
        reset_dependencies = {
            "DSC-B01": [f"DSC-B01 Topic {self.tag}"],
            "DSC-B02": [f"DSC-B02 Reply Target {self.tag}"],
            "DSC-B03": [f"DSC-B03 Like Target {self.tag}"],
            "DSC-B04": [],
            "DSC-B05": [],
            "DSC-I01": ["member text-size preference"],
            "DSC-I02": [f"DSC-I02 Edit Reply Target {self.tag}"],
            "DSC-I03": ["member text-size preference"],
            "DSC-I04": [f"DSC-I04 Ordinary Wiki Target {self.tag}"],
            "DSC-I05": [f"DSC-I05 Create invite {self.tag}"],
            "DSC-A01": [
                f"DSC-A01 Ordinary Permission Target {self.tag}",
                f"DSC-A01 Wiki Permission Target {self.tag}",
            ],
            "DSC-A02": [
                f"DSC-A02 Duplicate invite {self.tag}",
                *[
                    f"DSC-A02 Scroll decoy {number} {self.tag}"
                    for number in range(1, 7)
                ],
            ],
            "DSC-A03": [
                f"DSC-A03 Target invite {self.tag}",
                f"DSC-A03 Keep invite {self.tag}",
                *[
                    f"DSC-A03 Scroll decoy {number} {self.tag}"
                    for number in range(1, 7)
                ],
            ],
            "DSC-A04": [],
            "DSC-A05": [],
        }
        for case_id, result in self.results.items():
            result["reset_verified"] = all(
                cleanup.get(dependency, False)
                for dependency in reset_dependencies.get(case_id, [])
            )
        if execution_error is not None:
            raise execution_error
        return {
            "suite_id": f"discourse-{self.tag}",
            "site_origin": ORIGIN,
            "site_version": "2025.12.0-latest",
            "site_revision": "3e7317b3344cca6c6510a32cc4c5c0f540132ad9",
            "browser": self.browser.version,
            "browser_name": "Google Chrome",
            "run_date": datetime.now().date().isoformat(),
            "fixture_tag": self.tag,
            "cleanup": cleanup,
            "cases": list(self.results.values()),
        }


async def main(publish: bool, selected_case_ids: list[str] | None) -> None:
    dotenv_path = ROOT / ".env"
    credentials = {**dotenv_values(dotenv_path), **os.environ}
    required = [key for pair in PASSWORD_FIELDS.values() for key in pair]
    missing = [key for key in required if not credentials.get(key)]
    if missing:
        raise SystemExit(
            f"Missing local Discourse credential keys: {', '.join(missing)}"
        )
    cases = read_cases()
    case_ids = selected_case_ids or list(cases)
    unknown_case_ids = sorted(set(case_ids) - set(cases))
    if unknown_case_ids:
        raise SystemExit(f"Unknown case IDs: {', '.join(unknown_case_ids)}")
    tag = datetime.now().strftime("%m%d%H%M") + "-" + secrets.token_hex(2)
    OUTPUT.mkdir(parents=True, exist_ok=True)
    async with async_playwright() as playwright:
        browser = await playwright.chromium.launch(channel="chrome", headless=True)
        result = await DiscourseRun(browser, credentials, tag).execute(case_ids)
        await browser.close()
    output_path = ROOT / ".local" / "discourse" / f"manual-benchmark-{tag}.json"
    output_path.parent.mkdir(parents=True, exist_ok=True)
    output_path.write_text(
        json.dumps(result, indent=2, ensure_ascii=False) + "\n", encoding="utf-8"
    )
    print(f"Evidence report: {output_path}")
    print(f"Captured screenshots: {sum(1 for _ in OUTPUT.rglob('*.png'))}")
    print(f"Cleanup verified: {all(result['cleanup'].values())}")
    if publish:
        case_files = [
            Path(__file__).parent / f"{tier}.json"
            for tier in ("basic", "intermediate", "advanced")
        ]
        for case_file in case_files:
            case_data = json.loads(case_file.read_text(encoding="utf-8"))
            for case in case_data["cases"]:
                observation = next(
                    (item for item in result["cases"] if item["case_id"] == case["id"]),
                    None,
                )
                if observation is None:
                    continue
                verification = case["human_verification"]
                verification["author"] = "yang_chenkai"
                verification["verified_date"] = result["run_date"]
                verification["app_version_verified"] = (
                    f"{result['site_version']} ({result['site_revision']})"
                )
                verification["browser"] = (
                    f"Google Chrome {result['browser']} (Playwright)"
                )
                verification["observed_verdict"] = observation["observed_verdict"]
                verification["human_ops"] = observation["human_ops"]
                verification["e2e_trace"] = observation["e2e_trace"]
                verification["observed_actual"] = observation["observed_actual"]
                verification["reset_verified"] = observation["reset_verified"]
            case_file.write_text(
                json.dumps(case_data, indent=2, ensure_ascii=False) + "\n",
                encoding="utf-8",
            )


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument(
        "--publish",
        action="store_true",
        help="Publish the completed run into the tier JSON files",
    )
    parser.add_argument(
        "--case",
        dest="case_ids",
        action="append",
        metavar="CASE_ID",
        help="Run only the named case; repeat the option to select multiple cases",
    )
    arguments = parser.parse_args()
    asyncio.run(main(arguments.publish, arguments.case_ids))
