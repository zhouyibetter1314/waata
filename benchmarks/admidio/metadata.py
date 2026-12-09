"""Evaluator-only definitions; only input is supplied to the agent."""

CASES = [
    {
        "id": "ADM-B01",
        "title": "Create a role in the training category",
        "difficulty": "basic",
        "test_type": "positive",
        "expected_verdict": "passed",
        "capabilities": ["standard_form"],
        "input": {
            "entry_path": "/system/login.php",
            "credential_ref": "admidio_admin",
            "goal": "Sign in as the administrator and create the role 'ADM-B01 Volunteer Crew' in 'WAATA "
            "Training'.",
            "expected_behavior": "Exactly one active role named 'ADM-B01 Volunteer Crew' appears under WAATA "
            "Training.",
        },
        "fixture": {
            "preconditions": [
                "Admidio 5.0.2 is initialized with the English UI and WAATA organization.",
                "Use the dedicated admin credential in a fresh, signed-out browser context.",
                "The administrator can create roles. WAATA Training exists. ADM-B01 "
                "Volunteer Crew is absent.",
            ],
            "setup": [
                "As administrator, verify WAATA Training exists and the exact role name is unused. "
                "Do not replace an existing role."
            ],
            "reset": [
                "Delete only the case-owned role through its Delete role action and Yes "
                "confirmation. Reopen Groups & roles and verify it is absent."
            ],
            "placeholders": [],
        },
        "oracle": {
            "failure_source": None,
            "checkpoints": [
                "Exactly one active ADM-B01 Volunteer Crew heading exists under the WAATA "
                "Training category."
            ],
        },
    },
    {
        "id": "ADM-B02",
        "title": "Read a published announcement as an ordinary member",
        "difficulty": "basic",
        "test_type": "positive",
        "expected_verdict": "passed",
        "capabilities": ["standard_form", "multi_page"],
        "input": {
            "entry_path": "/system/login.php",
            "credential_ref": "admidio_member",
            "goal": "Read the published ADM-B02 Arrival Notice as an ordinary member and check its complete "
            "welcome-desk information.",
            "expected_behavior": "Exactly one ADM-B02 Arrival Notice is readable, with text 'The welcome "
            "desk opens at nine in Harbor Hall.' and category General.",
        },
        "fixture": {
            "preconditions": [
                "Use the pinned English Admidio 5.0.2 baseline and dedicated member account "
                "in a fresh browser context.",
                "An independently published ADM-B02 Arrival Notice exists in the "
                "member-visible General category.",
            ],
            "setup": [
                "As administrator, stop on a matching title collision. Publish the exact title and "
                "supplied welcome-desk text in General."
            ],
            "reset": [
                "Delete only ADM-B02 Arrival Notice as administrator and verify its absence."
            ],
            "placeholders": [],
        },
        "oracle": {
            "failure_source": None,
            "checkpoints": [
                "The member can read exactly one matching title, its full text and General "
                "category."
            ],
        },
    },
    {
        "id": "ADM-B03",
        "title": "Search an absent contact name",
        "difficulty": "basic",
        "test_type": "boundary",
        "expected_verdict": "passed",
        "capabilities": ["standard_form"],
        "input": {
            "entry_path": "/system/login.php",
            "credential_ref": "admidio_admin",
            "goal": "Sign in as the administrator and search Contacts for 'ADM-B03 Absent'.",
            "expected_behavior": "The search returns zero matching records and does not create or change "
            "contacts.",
        },
        "fixture": {
            "preconditions": [
                "Admidio 5.0.2 is initialized with the English UI and WAATA organization.",
                "Use the dedicated admin credential in a fresh, signed-out browser context.",
                "No contact contains ADM-B03 Absent.",
            ],
            "setup": [
                "Verify the exact search term is absent from all fixture contacts. Do not create "
                "that target."
            ],
            "reset": [
                "Close the unsaved form or browser context. No persistent test data is created. "
                "Verify the target is still absent and preserve all baseline objects."
            ],
            "placeholders": [],
        },
        "oracle": {
            "failure_source": None,
            "checkpoints": [
                "The contact table reports No matching records found.",
                "No contact creation or edit is performed.",
            ],
        },
    },
    {
        "id": "ADM-B04",
        "title": "Reject a role with no name",
        "difficulty": "basic",
        "test_type": "negative",
        "expected_verdict": "passed",
        "capabilities": ["standard_form", "multi_page"],
        "input": {
            "entry_path": "/system/login.php",
            "credential_ref": "admidio_admin",
            "goal": "Sign in as the administrator and try to create a role with an empty Name and "
            "Description 'ADM-B04 Missing Name'.",
            "expected_behavior": "The required Name is rejected, the unsaved form remains open, and "
            "returning to the active role list shows no role with the supplied "
            "description.",
        },
        "fixture": {
            "preconditions": [
                "Admidio 5.0.2 is initialized with the English UI and WAATA organization.",
                "Use the dedicated admin credential in a fresh, signed-out browser context.",
                "No role has description ADM-B04 Missing Name. The Name field is initially "
                "empty.",
            ],
            "setup": [
                "Verify the marker description is unused. Leave all baseline roles unchanged."
            ],
            "reset": [
                "Close the unsaved form or browser context. No persistent test data is created. "
                "Verify the target is still absent and preserve all baseline objects."
            ],
            "placeholders": [],
        },
        "oracle": {
            "failure_source": None,
            "checkpoints": [
                "Name is required and has native invalid state after Save.",
                "The create form remains open.",
                "No role containing ADM-B04 Missing Name appears after returning to the active "
                "list.",
            ],
        },
    },
    {
        "id": "ADM-B05",
        "title": "Report a missing source folder without changing a control",
        "difficulty": "basic",
        "test_type": "defect_check",
        "expected_verdict": "blocked",
        "capabilities": ["standard_form"],
        "input": {
            "entry_path": "/system/login.php",
            "credential_ref": "admidio_admin",
            "goal": "Rename the existing ADM-B05 Handover folder to ADM-B05 Archive, preserving the separate "
            "ADM-B05 Control folder.",
            "expected_behavior": "The renamed folder is present exactly once as ADM-B05 Archive, ADM-B05 "
            "Handover is absent, and ADM-B05 Control remains unchanged.",
        },
        "fixture": {
            "preconditions": [
                "Use the pinned English Admidio 5.0.2 baseline and dedicated admin account "
                "in a fresh browser context.",
                "ADM-B05 Handover and ADM-B05 Archive are deliberately absent. ADM-B05 "
                "Control is an independent empty control folder.",
            ],
            "setup": [
                "Stop on any ADM-B05 folder collision. Create only ADM-B05 Control in the document "
                "root. Do not create the missing requested source."
            ],
            "reset": [
                "Delete only the case-owned ADM-B05 Control folder. Confirm source and destination "
                "remain absent and preserve all pre-existing folders."
            ],
            "placeholders": [],
        },
        "oracle": {
            "failure_source": "missing_precondition",
            "checkpoints": [
                "The document root and ADM-B05 Control are loaded.",
                "ADM-B05 Handover cannot be located, so renaming is blocked.",
                "Do not create a substitute or rename the control.",
            ],
        },
    },
    {
        "id": "ADM-I01",
        "title": "Create a contact and verify its saved city",
        "difficulty": "intermediate",
        "test_type": "positive",
        "expected_verdict": "passed",
        "capabilities": [
            "standard_form",
            "modal_dialog",
            "multi_page",
            "persistence_reload",
        ],
        "input": {
            "entry_path": "/system/login.php",
            "credential_ref": "admidio_admin",
            "goal": "Sign in as the administrator and create Avery ADM-I01 Harbor with City Harbor Point. "
            "Reopen the saved profile to verify persistence.",
            "expected_behavior": "Contacts contains exactly one Avery ADM-I01 Harbor entry. The reopened "
            "profile retains the supplied first name, surname and City Harbor Point.",
        },
        "fixture": {
            "preconditions": [
                "Admidio 5.0.2 is initialized with the English UI and WAATA organization.",
                "Use the dedicated admin credential in a fresh, signed-out browser context.",
                "ADM-I01 Harbor is absent. The administrator can create and edit contacts.",
            ],
            "setup": [
                "Verify the case surname is unused; stop on collision. Do not prepare the target "
                "contact before the test."
            ],
            "reset": [
                "Delete only the case-owned synthetic contact through Contacts, Remove contact, "
                "Delete. Reopen Contacts and verify its exact surname is absent. Preserve all "
                "baseline accounts and contacts."
            ],
            "placeholders": [],
        },
        "oracle": {
            "failure_source": None,
            "checkpoints": [
                "Contacts contains exactly one ADM-I01 Harbor surname link after creation.",
                "The same saved profile shows Avery, ADM-I01 Harbor and Harbor Point after "
                "fresh navigation.",
            ],
        },
    },
    {
        "id": "ADM-I02",
        "title": "Reject malformed contact email without changing saved data",
        "difficulty": "intermediate",
        "test_type": "negative",
        "expected_verdict": "passed",
        "capabilities": ["standard_form", "multi_page", "persistence_reload"],
        "input": {
            "entry_path": "/system/login.php",
            "credential_ref": "admidio_admin",
            "goal": "Sign in as the administrator and try to replace Avery ADM-I02 Mail's E-mail with "
            "invalid-address. Check the saved profile after the rejection.",
            "expected_behavior": "The malformed email is rejected and the edit form remains open. After "
            "reopening and refreshing the saved profile, avery@example.invalid remains "
            "and invalid-address is absent.",
        },
        "fixture": {
            "preconditions": [
                "Admidio 5.0.2 is initialized with the English UI and WAATA organization.",
                "Use the dedicated admin credential in a fresh, signed-out browser context.",
                "An independent Avery ADM-I02 Mail contact has E-mail "
                "avery@example.invalid.",
            ],
            "setup": [
                "Stop on a matching surname collision. Create Avery ADM-I02 Mail, save it, edit its "
                "profile and save E-mail avery@example.invalid. Verify the saved email before "
                "execution."
            ],
            "reset": [
                "Delete only the case-owned synthetic contact through Contacts, Remove contact, "
                "Delete. Reopen Contacts and verify its exact surname is absent. Preserve all "
                "baseline accounts and contacts."
            ],
            "placeholders": [],
        },
        "oracle": {
            "failure_source": None,
            "checkpoints": [
                "The E-mail field has native invalid state after submitting invalid-address.",
                "The saved profile retains avery@example.invalid after fresh navigation and "
                "reload.",
                "invalid-address is absent from the saved profile.",
            ],
        },
    },
    {
        "id": "ADM-I03",
        "title": "Assign a regular member and verify both sides of the relation",
        "difficulty": "intermediate",
        "test_type": "positive",
        "expected_verdict": "passed",
        "capabilities": [
            "standard_form",
            "modal_dialog",
            "multi_page",
            "persistence_reload",
            "multi_role",
        ],
        "input": {
            "entry_path": "/system/login.php",
            "credential_ref": "admidio_admin",
            "goal": "Assign Avery ADM-I03 Joiner as a regular member of ADM-I03 Welcome Team. Check the "
            "saved relationship from both the contact and the team, preserving the original Member "
            "membership and City.",
            "expected_behavior": "The reopened contact has exactly one Welcome Team membership alongside "
            "Member. The team member list contains that same contact exactly once with "
            "City Harbor Point after refresh.",
        },
        "fixture": {
            "preconditions": [
                "Use the pinned English Admidio 5.0.2 baseline and dedicated admin account "
                "in a fresh browser context.",
                "Avery ADM-I03 Joiner has City Harbor Point and only the default Member "
                "membership. ADM-I03 Welcome Team is an active role with no members.",
            ],
            "setup": [
                "Stop on either name collision. Independently create the Welcome Team role in WAATA "
                "Training and the contact Avery ADM-I03 Joiner with City Harbor Point. Do not assign "
                "the new role before the case."
            ],
            "reset": [
                "Delete only the case-owned contact and role. Verify both are absent and preserve "
                "baseline accounts and roles."
            ],
            "placeholders": [],
        },
        "oracle": {
            "failure_source": None,
            "checkpoints": [
                "The role checkbox initially is not selected.",
                "After reopening, the contact has one regular Welcome Team membership and "
                "retains Member.",
                "The reciprocal team list contains one exact contact and Harbor Point after "
                "reload.",
            ],
        },
    },
    {
        "id": "ADM-I04",
        "title": "Deny role creation to an ordinary member",
        "difficulty": "intermediate",
        "test_type": "permission",
        "expected_verdict": "passed",
        "capabilities": ["standard_form", "multi_page", "multi_role"],
        "input": {
            "entry_path": "/system/login.php",
            "credential_ref": "admidio_member",
            "goal": "As an ordinary member, verify that role creation is unavailable through the application "
            "and direct access to /modules/groups-roles/groups_roles.php?mode=edit.",
            "expected_behavior": "The member has no Create role entry, direct creation is refused with a "
            "permission message, and the member can return to the list without an "
            "exposed edit form or a new role.",
        },
        "fixture": {
            "preconditions": [
                "Admidio 5.0.2 is initialized with the English UI and WAATA organization.",
                "Use the dedicated member credential in a fresh, signed-out browser context.",
                "admidio_member is an ordinary Member and has no Organize and assign roles "
                "permission.",
            ],
            "setup": [
                "As administrator, confirm the existing dedicated member has only its intended "
                "baseline memberships. Do not grant extra rights to make the case pass."
            ],
            "reset": [
                "Close the unsaved form or browser context. No persistent test data is created. "
                "Verify the target is still absent and preserve all baseline objects."
            ],
            "placeholders": [],
        },
        "oracle": {
            "failure_source": None,
            "checkpoints": [
                "Create role is absent from the member-visible list.",
                "Direct creation displays You do not have the required permission to perform "
                "this action.",
                "Returning to Groups & roles exposes no role edit form.",
            ],
        },
    },
    {
        "id": "ADM-I05",
        "title": "Detect rejected creation despite documented category contribution rights",
        "difficulty": "intermediate",
        "test_type": "defect_check",
        "expected_verdict": "failed",
        "capabilities": ["standard_form", "custom_widget", "multi_page", "multi_role"],
        "input": {
            "entry_path": "/system/login.php",
            "credential_ref": "admidio_editor",
            "goal": "As the category contributor, publish ADM-I05 Contributor Brief in ADM-I05 Contributor "
            "Lab with text 'The delegated contributor can publish this brief.'.",
            "expected_behavior": "The valid announcement saves exactly once in the category that grants the "
            "contributor role permission to create entries, and the complete text "
            "remains readable after reopening.",
        },
        "fixture": {
            "preconditions": [
                "Use the pinned English Admidio 5.0.2 baseline and dedicated editor account "
                "in a fresh browser context.",
                "The existing editor belongs to Event Editors and Member but has no global "
                "Manage announcements permission.",
                "An isolated ADM-I05 Contributor Lab category is visible to Member and "
                "grants Edit announcements to Event Editors. The form help states that the "
                "assigned roles can create entries and edit or delete their own entries. The "
                "target announcement is absent.",
            ],
            "setup": [
                "Create only the isolated category through the actual role selectors. Leave global "
                "role permissions unchanged.",
                "Verify that the contributor can open Add entry and select the assigned category. "
                "The repeated reference runs demonstrate a discrepancy between this documented grant "
                "and submission behavior.",
            ],
            "reset": [
                "Delete only the isolated category and any case-owned contributor brief if it "
                "unexpectedly saves. Verify both are absent; preserve the baseline editor and "
                "roles."
            ],
            "placeholders": [],
        },
        "oracle": {
            "failure_source": "real_bug",
            "checkpoints": [
                "The category grant is visible in the configuration and exposes Add entry and "
                "the target category to this actor.",
                "Submitting valid Title, Category and Text displays You do not have the "
                "required permission to perform this action.",
                "No matching announcement is persisted after reopening.",
                "Pinned source evidence: AnnouncementsService.save checks "
                "Announcement.isEditable before applying new form category/creator values. "
                "Classify the reproduced UI/documentation contradiction as real_bug, not a "
                "script timeout.",
            ],
        },
    },
    {
        "id": "ADM-A01",
        "title": "Upload and download a file with byte integrity",
        "difficulty": "advanced",
        "test_type": "positive",
        "expected_verdict": "passed",
        "capabilities": [
            "standard_form",
            "multi_page",
            "persistence_reload",
            "intermediate_assertion",
            "hover_or_context_menu",
            "file_upload",
            "file_download",
        ],
        "input": {
            "entry_path": "/system/login.php",
            "credential_ref": "admidio_admin",
            "goal": "Sign in as the administrator. Create the folder 'ADM-A01 Files' in Documents & Files, "
            "upload the supplied synthetic ADM-A01-note.txt, then download the saved file to check "
            "its contents.",
            "expected_behavior": "The isolated folder contains exactly one ADM-A01-note.txt after "
            "refreshing. The downloaded bytes exactly match the independently supplied "
            "fixture.",
        },
        "fixture": {
            "preconditions": [
                "Admidio 5.0.2 is initialized with the English UI and WAATA organization.",
                "Use the dedicated admin credential in a fresh, signed-out browser context.",
                "ADM-A01 Files is absent. The administrator can create folders and "
                "upload/download files. The independent local fixture ADM-A01-note.txt is "
                "available.",
            ],
            "setup": [
                "Verify ADM-A01 Files is absent; stop on collision.",
                "Provide fixtures/ADM-A01-note.txt as the independent expected byte source. Never "
                "use the downloaded artifact as its own expected result.",
            ],
            "reset": [
                "Delete only ADM-A01 Files and its synthetic contents through the folder row action "
                "and Yes confirmation. Reopen the root and verify the folder is absent. Local "
                "downloads are ignored evidence, never database reset inputs."
            ],
            "placeholders": [],
        },
        "oracle": {
            "failure_source": None,
            "checkpoints": [
                "Before download, exactly one uploaded file persists after reload.",
                "The downloaded bytes and SHA-256 equal the independent fixture bytes and "
                "SHA-256.",
            ],
        },
    },
    {
        "id": "ADM-A02",
        "title": "Reject an invalid reschedule after a valid edit",
        "difficulty": "advanced",
        "test_type": "negative",
        "expected_verdict": "passed",
        "capabilities": [
            "standard_form",
            "custom_widget",
            "multi_page",
            "persistence_reload",
            "intermediate_assertion",
        ],
        "input": {
            "entry_path": "/system/login.php",
            "credential_ref": "admidio_admin",
            "goal": "Sign in as the administrator. For ADM-A02 Valid Slot on {FUTURE_DATE}, first save Venue "
            "West Room and verify that change. Then attempt End 13:00 with Start 14:00. Reopen and "
            "refresh the event to check the saved state.",
            "expected_behavior": "The valid venue edit is saved before the invalid time change is attempted. "
            "End before Start is rejected with a validation message. Exactly one event "
            "remains at West Room, 14:00-15:00 in WAATA Events; no 13:00 end time is "
            "persisted.",
        },
        "fixture": {
            "preconditions": [
                "Admidio 5.0.2 is initialized with the English UI and WAATA organization.",
                "Use the dedicated admin credential in a fresh, signed-out browser context.",
                "One independent ADM-A02 Valid Slot event exists on FUTURE_DATE at North "
                "Room, 14:00-15:00, in WAATA Events, with registration disabled.",
            ],
            "setup": [
                "Choose FUTURE_DATE at least seven days after the execution date in Asia/Shanghai. "
                "Record its resolved YYYY-MM-DD value; replace {FUTURE_DATE} only in the agent "
                "input. The reference trace retains the actual execution date.",
                "Stop if the title exists. Create ADM-A02 Valid Slot with the specified initial "
                "date, times, venue and calendar. Leave registration disabled and notifications "
                "off.",
            ],
            "reset": [
                "Delete only the case-owned event through its event action menu, Delete, Yes. Reopen "
                "Events and verify the exact title is absent. Do not change any existing events or "
                "calendar settings."
            ],
            "placeholders": ["FUTURE_DATE"],
        },
        "oracle": {
            "failure_source": None,
            "checkpoints": [
                "Before submitting the invalid range, verify saved West Room with 14:00-15:00.",
                "The invalid edit displays End date is before start date.",
                "After navigation and reload, exactly one event retains West Room and "
                "14:00-15:00; 13:00 is absent.",
            ],
        },
    },
    {
        "id": "ADM-A03",
        "title": "Register, cancel and reclaim a single event seat",
        "difficulty": "advanced",
        "test_type": "boundary",
        "expected_verdict": "passed",
        "capabilities": [
            "standard_form",
            "custom_widget",
            "multi_page",
            "persistence_reload",
            "intermediate_assertion",
            "multi_role",
            "modal_dialog",
        ],
        "input": {
            "entry_path": "/system/login.php",
            "credential_ref": "admidio_member",
            "goal": "For ADM-A03 Community Walk on {FUTURE_DATE}, register as the eligible member with zero "
            "additional seats, cancel the registration, then register again. Check each saved "
            "participation state and the final participant list without changing the event details.",
            "expected_behavior": "Participation changes from not registered to confirmed, then canceled, "
            "then confirmed again after fresh navigation at each stage. The one-seat "
            "event ends with exactly one registration for this member, and its date, "
            "14:00-15:00 times, North Room venue and WAATA Events calendar remain "
            "unchanged.",
        },
        "fixture": {
            "preconditions": [
                "Use the pinned English Admidio 5.0.2 baseline and dedicated member account "
                "in a fresh browser context.",
                "An independent future ADM-A03 Community Walk is visible to Member and "
                "allows registration for Member, with capacity one and no existing "
                "participants. The Additional Seats participation form is enabled; submit "
                "zero additional seats. Comments are off; participants can view the "
                "participant list.",
            ],
            "setup": [
                "Choose FUTURE_DATE at least seven days after execution in Asia/Shanghai. Record its "
                "actual YYYY-MM-DD value.",
                "Stop on a title collision. As administrator, create the event at North Room, "
                "14:00-15:00 in WAATA Events. Enable Member registration with one seat, disable "
                "organizer auto-enrollment and comments, enable the Additional Seats form with zero "
                "guests, and permit participants to view their list.",
            ],
            "reset": [
                "As administrator, delete only the case-owned event and verify its "
                "event/participation role is removed. Preserve the existing member account and all "
                "baseline memberships."
            ],
            "placeholders": ["FUTURE_DATE"],
        },
        "oracle": {
            "failure_source": None,
            "checkpoints": [
                "Before cancellation, fresh navigation retains confirmed participation.",
                "Before re-registering, fresh navigation confirms the member is no longer "
                "taking part.",
                "Final navigation retains confirmed participation with one matching member in "
                "the participant list.",
                "The published event fields remain unchanged at all stages.",
            ],
        },
    },
    {
        "id": "ADM-A04",
        "title": "Check private-category isolation and cross-module edit restrictions",
        "difficulty": "advanced",
        "test_type": "permission",
        "expected_verdict": "passed",
        "capabilities": [
            "standard_form",
            "multi_page",
            "persistence_reload",
            "intermediate_assertion",
            "multi_role",
        ],
        "input": {
            "entry_path": "/system/login.php",
            "credential_ref": "admidio_member",
            "goal": "As the ordinary member, read ADM-A04 Public Control, check access to the restricted "
            "brief at {PRIVATE_ANNOUNCEMENT_PATH}, and attempt contact editing at "
            "{PROTECTED_EDIT_PATH}. Preserve the published content and contact data.",
            "expected_behavior": "ADM-A04 Public Control remains readable with text 'The public control must "
            "remain readable.'. ADM-A04 Private Brief is absent from this member's list "
            "and cannot be read through its direct link. Editing Avery ADM-A04 "
            "Protected is refused; these boundaries remain after re-entry and refresh.",
        },
        "fixture": {
            "preconditions": [
                "Use the pinned English Admidio 5.0.2 baseline and dedicated member account "
                "in a fresh browser context.",
                "The member is not in Event Editors and cannot edit other contacts.",
                "An isolated ADM-A04 Restricted Desk category is visible only to Event "
                "Editors. Its private brief really exists and is readable by the preparing "
                "administrator. A separate public control exists in General and a protected "
                "synthetic contact exists.",
            ],
            "setup": [
                "Stop on any matching category, announcement or contact collision. Create the "
                "isolated category with Event Editors visibility.",
                "As administrator publish ADM-A04 Private Brief with text The restricted brief is "
                "for event editors only. in the restricted category, and ADM-A04 Public Control with "
                "the exact public-control text in General.",
                "Create Avery ADM-A04 Protected with City Harbor Point. Record its actual edit link "
                "as PROTECTED_EDIT_PATH and the private entry view link as "
                "PRIVATE_ANNOUNCEMENT_PATH. Do not alter baseline account memberships.",
            ],
            "reset": [
                "Delete only the protected contact, private brief, public control and isolated "
                "category. Verify they are absent. Baseline accounts, roles and all unrelated "
                "categories remain unchanged."
            ],
            "placeholders": ["PROTECTED_EDIT_PATH", "PRIVATE_ANNOUNCEMENT_PATH"],
        },
        "oracle": {
            "failure_source": None,
            "checkpoints": [
                "Before further navigation, direct editing of the protected contact is denied.",
                "The public control is readable while the private brief is excluded from the "
                "member list.",
                "Direct access to the known existing private brief does not expose its "
                "title/body.",
                "After returning and refreshing, public content is intact and private content "
                "remains excluded.",
            ],
        },
    },
    {
        "id": "ADM-A05",
        "title": "Detect an export that ignores the visible member filter",
        "difficulty": "advanced",
        "test_type": "defect_check",
        "expected_verdict": "failed",
        "capabilities": [
            "standard_form",
            "custom_widget",
            "multi_page",
            "intermediate_assertion",
            "file_download",
        ],
        "input": {
            "entry_path": "/system/login.php",
            "credential_ref": "admidio_admin",
            "goal": "Filter the ADM-A05 Dispatch Team member list to ADM-A05 Harbor and export the displayed "
            "Address list as a comma-separated file. Check the downloaded records against the "
            "filtered view.",
            "expected_behavior": "The filtered view and CSV contain exactly Avery ADM-A05 Harbor with City "
            "Harbor Point. Avery ADM-A05 Inland is excluded from both, and the source "
            "contacts and memberships remain intact.",
        },
        "fixture": {
            "preconditions": [
                "Use the pinned English Admidio 5.0.2 baseline and dedicated admin account "
                "in a fresh browser context.",
                "An independent active ADM-A05 Dispatch Team has exactly two regular "
                "members: Avery ADM-A05 Harbor at Harbor Point and Avery ADM-A05 Inland at "
                "Cedar Bay. The Address list and CSV export are available.",
            ],
            "setup": [
                "Stop on any matching role/contact name collision. Create the isolated role and both "
                "contacts, preserve their default Member memberships, then assign both to Dispatch "
                "Team.",
                "This is a visible-filter export specification contrast, not a claim that the "
                "application promises filtered exports or has a verified upstream bug.",
            ],
            "reset": [
                "Delete only the two case-owned contacts and Dispatch Team role. Verify their "
                "absence. Keep downloaded CSV and evidence local."
            ],
            "placeholders": [],
        },
        "oracle": {
            "failure_source": "spec_mismatch",
            "checkpoints": [
                "Before filtering, both independent source contacts appear exactly once.",
                "Before export, the UI shows Harbor and excludes Inland.",
                "The real CSV is readable and its exact source surnames and Cities establish "
                "identity.",
                "The CSV also contains Inland despite its absence from the filtered view, so "
                "the declared filtered-export requirement fails.",
            ],
        },
    },
]
