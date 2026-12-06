// Scenario definitions and visible assertions for the fixed 4gaBoards baseline.
module.exports = ({controls:C, title, expect, assert, path, fs, execFileSync}) => {
  const cases = [];
  const add = (id, name, type, verdict, caps, goal, expected, setup, checkpoints, prepare, run, source = null, credential = 'boards_admin') => {
    cases.push({id:`4GB-${id}`, title:name, difficulty:{B:'basic',I:'intermediate',A:'advanced'}[id[0]], test_type:type,
      expected_verdict:verdict, capabilities:caps, input:{entry_path:'/',credential_ref:credential,goal,expected_behavior:expected},
      fixture:{preconditions:[setup[0]],setup,reset:[`Remove only the isolated 4GB-${id} project and temporary viewer, if created. Verify they are absent from the project and user lists.`],placeholders:[]},
      oracle:{failure_source:source,checkpoints},prepare,run});
  };
  const result = (summary, verdict = 'passed') => ({verdict,summary});
  const text = (p, name) => p.getByText(name,{exact:true});
  const button = (p, name) => p.getByRole('button',{name,exact:true});
  const byTitle = (p, name) => p.locator('button'+title(name));
  const input = (p, placeholder) => p.getByPlaceholder(placeholder,{exact:true});
  const list = (p, name) => p.locator(C.listName+title(name));
  const row = (p, name) => p.locator('[class*="List_innerWrapper"]').filter({has:list(p,name)});
  const cards = (p, name) => p.locator(C.cardName+title(name));
  const cardBox = (p, name) => p.locator('div[class*="Card_content__"]').filter({has:cards(p,name)});
  const boardForm = p => p.locator('form').filter({has:p.locator('input[name=name]:visible')});
  const formWith = (p, loc) => p.locator('form').filter({has:loc});
  const tile = (p,name) => p.locator('[class*="projectTitle"]'+title(name));
  const sidebar = (p,name) => p.locator('a[class*="sidebarItemInner"]').filter({has:text(p,name)});
  const none = l => expect(l).toHaveCount(0);
  const shown = l => expect(l).toBeVisible();
  const description = p => p.locator('button[class*="CardModal_descriptionText__"]');
  const editor = p => input(p,'Enter description...');
  const openBoard = (r,d, cue=C.addList, summary="The board loads with the Add List control.") =>
    r.goto(d.url, () => shown(r.page.locator(cue)),summary);
  const openCard = (r,name) => r.click(`Card '${name}'`,cardBox(r.page,name),
    () => expect(r.page.locator(C.cardModalTitle)).toHaveText(name),`The card dialog shows the title '${name}'.`);
  const cardFixture = async (f, descriptionText) => {
    const d = await f.make();
    const l = await d.list('Inbox');
    const card = await f.card(l,'Handover',65536,descriptionText);
    return {...d,l,card};
  };

  add('B01','Create a project visible in both dashboard regions','positive','passed',['standard_form','custom_widget','persistence_reload'],
    "Create the project '4GB-B01 Release Lab' as a project administrator.",
    'After returning to the dashboard and refreshing, the project appears exactly once in both the dashboard and the sidebar, and both entries open the same project.',
    ["The administrator can create projects and '4GB-B01 Release Lab' does not exist."],
    ['Dashboard and sidebar each contain one new entry with the same destination.'],
    async f => {const name=f.prefix('Release Lab'); return {name,cleanupName:await f.prepareProjectCreation(name)};},
    async (r,d) => {
      const p=r.page, field=input(p,'Enter project name...');
      try {
        await r.click('Dashboard header Add Project button',p.locator(C.addProject),()=>shown(field),'The Add Project name field opens.');
        await r.fill('Project name field',field,d.name,`The project name field contains '${d.name}'.`);
        await r.click('Add Project form submit button',formWith(p,field).locator('button[type=submit]'),()=>expect(p).toHaveURL(/\/projects\/\d+/),'The new project page opens.');
        await r.goto('/',()=>shown(tile(p,d.name)),`The dashboard shows '${d.name}'.`);
        await r.reload(()=>shown(tile(p,d.name)),'The new project remains visible after refreshing.');
        await r.verify('Dashboard project tile and sidebar project link','Each region has one matching entry and both links point to the same project.',true,async()=>{
          await expect(tile(p,d.name)).toHaveCount(1); await expect(sidebar(p,d.name)).toHaveCount(1);
          assert.equal(await tile(p,d.name).evaluate(el=>el.closest('a').getAttribute('href')),await sidebar(p,d.name).getAttribute('href'));
        },'Exactly one matching entry appears in each region, and both have the same project destination.');
        return result('The project remains visible once in both dashboard regions after refresh, with matching destinations.');
      } finally { await d.cleanupName(); }
    });

  add('B02','Transition an empty board to exactly one list','boundary','passed',['standard_form','persistence_reload'],
    "Add the first list, 'Incoming', to the empty Work board.", 'After refreshing, Work shows exactly one list named Incoming.',
    ['Project 4GB-B02 Lab contains an empty board named Work.'], ['Confirm zero lists before creation and one Incoming list after refresh.'],
    f=>f.make(),async(r,d)=>{
      const p=r.page, field=p.locator('textarea[name=name]:visible');
      await openBoard(r,d);
      await r.verify('Work board lists','There are no lists before creating Incoming.',true,()=>none(p.locator(C.listName)),'No list headings appear on Work.');
      await r.click('Add List button',p.locator(C.addList),()=>shown(field),'The new-list name field opens.');
      await r.fill('List name field',field,'Incoming',"The list name field contains 'Incoming'.");
      await r.click('Add List form submit button',formWith(p,field).locator('button[type=submit]'),()=>shown(list(p,'Incoming')),'Incoming appears on Work.');
      await r.reload(()=>shown(list(p,'Incoming')),'Incoming remains after refreshing.');
      await r.verify('Work board list headings','Exactly one list is present and its name is Incoming.',true,async()=>{
        await expect(p.locator(C.listName)).toHaveCount(1); await shown(list(p,'Incoming'));
      },'The single list heading is Incoming.');
      return result('The empty board gained exactly one Incoming list and it persisted after reload.');
    });

  add('B03','Create a card in the requested list','positive','passed',['standard_form','modal_dialog','persistence_reload'],
    "Create a card named 'Confirm delivery' in Inbox.", 'Inbox contains exactly one Confirm delivery card and its details show the same title after re-opening the board.',
    ['Project 4GB-B03 Lab contains Work with one empty Inbox list.'],['The saved card is unique within Inbox and its dialog title matches.'],
    async f=>{const d=await f.make(); await d.list('Inbox'); return d;},async(r,d)=>{
      const p=r.page, inbox=row(p,'Inbox'), field=inbox.locator('textarea[name=name]');
      await openBoard(r,d);
      await r.click('Add card button in Inbox',inbox.locator(C.addCard),()=>shown(field),'The card name form opens inside Inbox.');
      await r.fill('Card name field in Inbox',field,'Confirm delivery','The card name field contains Confirm delivery.');
      await r.click('Add card form submit button',inbox.locator('form').filter({has:p.locator('textarea[name=name]')}).locator('button[type=submit]'),()=>shown(cards(p,'Confirm delivery')),'The new card is visible in Inbox.');
      await r.reload(()=>shown(cards(p,'Confirm delivery')),'The saved card remains visible after refreshing.');
      await openCard(r,'Confirm delivery');
      await r.verify('Inbox and card dialog','Inbox contains one matching card and the dialog title is Confirm delivery.',true,async()=>{
        await expect(inbox.locator(C.cardName+title('Confirm delivery'))).toHaveCount(1); await expect(p.locator(C.cardModalTitle)).toHaveText('Confirm delivery');
      },'Inbox has one matching card and its details show Confirm delivery.');
      return result('The card was created in Inbox and its persisted dialog title matched.');
    });

  add('B04','Reject project creation with a blank name','negative','passed',['standard_form','custom_widget'],
    'Try to create a project with a blank project name.', 'The blank project is not created and the dashboard project list is unchanged.',
    ['The administrator is allowed to create projects.'],['An empty name does not add a dashboard project.'],
    async f=>({}),async r=>{
      const p=r.page, field=input(p,'Enter project name...'), tiles=p.locator('[class*="projectTitle"]');
      await shown(p.locator(C.addProject));
      const original=await tiles.count();
      await r.click('Dashboard header Add Project button',p.locator(C.addProject),()=>shown(field),'The Add Project name field opens and is empty.');
      await r.click('Add Project form submit button',formWith(p,field).locator('button[type=submit]'),()=>expect(p).toHaveURL(/\/$/),'Submitting the blank name does not open a project.');
      await r.verify('Dashboard project tiles','The tile count has not changed.',true,()=>expect(tiles).toHaveCount(original),`The dashboard still has ${original} project tiles.`);
      return result('The blank name did not create a project or change the dashboard tile count.');
    });

  add('B05','Report a missing target card as blocked','defect_check','blocked',['multi_page'],
    "Open the card 'Missing handover' in Inbox on the Work board and read its description.",
    'The named card can be opened in Inbox and its description read without modifying other cards.',
    ['Project 4GB-B05 Lab contains Work and Inbox, with only a different card named Handover.'],
    ['Inbox is loaded and Handover is visible, but the requested card is absent.'],
    f=>cardFixture(f),async(r,d)=>{
      const p=r.page;
      await r.goto(d.url,()=>shown(cards(p,'Handover')),'Work loads and Inbox shows Handover.');
      await r.verify('Inbox card named Missing handover','The requested card is available in Inbox.',false,async()=>{
        await shown(list(p,'Inbox')); await shown(cards(p,'Handover')); await none(cards(p,'Missing handover'));
      },'Inbox is loaded with Handover, but contains no card named Missing handover.');
      return result('The named card is absent from the loaded Inbox, so the operation is blocked without changing the other card.','blocked');
    },'missing_precondition');

  const descFlow = (id, cancel) => {
    const original='Leave the parcel at reception.';
    const updated='Confirm pickup at the north desk.';
    add(id,cancel?'Discard an unsaved description edit':'Save and retain a card description',cancel?'negative':'positive','passed',
      ['standard_form','modal_dialog','persistence_reload'],
      cancel?`Edit Handover to say '${updated}', then discard the edit with Cancel.`:`Set the Handover description to '${updated}'.`,
      cancel?`After re-opening Handover, the original description '${original}' remains and the draft is absent.`:`After re-opening Handover, its full description is '${updated}'.`,
      [`Work has an Inbox containing Handover${cancel?` with description '${original}'`:' with an empty description'}.`],
      ['Re-open the same card from Work and compare the stored description exactly.'],
      f=>cardFixture(f,cancel?original:undefined),async(r,d)=>{
        const p=r.page, expected=cancel?original:updated;
        await openBoard(r,d);
        await openCard(r,'Handover');
        await r.click(cancel?'Edit description preview':'Add description button',
          cancel?description(p):p.locator('button[class*="CardModal_descriptionButton__"]'),()=>shown(editor(p)),'The description editor opens in Edit mode.');
        await r.fill('Description editor',editor(p),updated,`The editor contains '${updated}'.`);
        const action=cancel?'Cancel':'Save';
        await r.click(`${action} in the description editor`,button(p,action),()=>expect(description(p)).toHaveText(expected),`The description preview shows '${expected}'.`);
        await r.goto(d.url,()=>shown(cards(p,'Handover')),'Work is open and Handover is visible in Inbox.');
        await openCard(r,'Handover');
        await r.verify('Saved Handover description','The reopened card shows the expected full description.',true,
          ()=>expect(description(p)).toHaveText(expected),`The saved description is exactly '${expected}'.`);
        return result(cancel?'The draft was discarded; the original description remained after re-opening.':'The complete description was saved and remained after re-opening.');
      });
  };
  descFlow('I01',false);
  descFlow('I02',true);

  add('I03','Filter to zero cards and recover the original set','boundary','passed',['standard_form','intermediate_assertion'],
    "Search Work for 'NoSuchParcel'; then remove the filter.", 'The nonmatching query shows zero cards in Inbox; removing the filter restores Quartz and Amber.',
    ['Work contains Quartz and Amber in Inbox, and no card matches NoSuchParcel.'],
    ['Confirm zero cards with the query active before clearing it.','Both original cards return after removing the query.'],
    async f=>{const d=await f.make();const l=await d.list('Inbox');await f.card(l,'Quartz');await f.card(l,'Amber',131072);return d;},async(r,d)=>{
      const p=r.page, query=input(p,'Filter cards...'), inbox=row(p,'Inbox');
      await r.goto(d.url,async()=>{await shown(cards(p,'Quartz'));await shown(cards(p,'Amber'));},'Inbox shows Quartz and Amber before filtering.');
      await r.fill('Filter cards field',query,'NoSuchParcel',"The filter field contains 'NoSuchParcel'.");
      await r.verify('Filtered Inbox','The nonmatching query shows no cards.',true,()=>none(inbox.locator(C.cardName)),'The Inbox heading remains visible and there are zero matching cards.');
      await r.fill('Filter cards field',query,'','The filter field is empty.');
      await r.verify('Unfiltered Inbox','Quartz and Amber are visible again.',true,async()=>{await shown(cards(p,'Quartz'));await shown(cards(p,'Amber'));},'Quartz and Amber both return to Inbox.');
      return result('The nonmatching search showed no cards; clearing it restored both original cards.');
    });

  add('I04','A viewer can read but cannot add board content','permission','passed',['multi_role','multi_page'],
    'Sign in as a viewer and check the existing Inbox on Work.', 'The viewer can see Handover but cannot create lists or cards.',
    ['Work contains Inbox and Handover. Assign a temporary non-admin Viewer to Work without commenting rights.'],
    ['Verify the existing card is visible and both creation controls are unavailable.'],
    async f=>{const d=await cardFixture(f);return {...d,user:await f.viewer(d.board,false)};},async(r,d)=>{
      const p=r.page;
      await r.goto(d.url,()=>shown(cards(p,'Handover')),'The viewer can read Inbox and Handover on Work.');
      await r.verify('Work and Inbox creation controls','The viewer cannot add a list or a card.',true,async()=>{
        await shown(cards(p,'Handover')); await none(p.locator(C.addList)); await none(row(p,'Inbox').locator(C.addCard));
      },'Handover is visible, and neither Add List nor Add card is present.');
      return result('The board was readable, while both creation controls were absent for the viewer.');
    },null,'boards_viewer');

  add('I05','Detect a mismatch in the Kanban workflow template','defect_check','failed',['standard_form','custom_widget','multi_page'],
    'Create a board named Workflow with the Kanban template in the Release project, and inspect its default workflow.',
    'The Workflow board includes a dedicated Blocked list for triage alongside Todo and In Progress.',
    ['Project 4GB-I05 Release exists and contains no board named Workflow.'],['Verify the saved Kanban board opens and check for the required Blocked list.'],
    async f=>{const p=await f.project('Release'); return {url:`/projects/${p.id}`};},async(r,d)=>{
      const p=r.page, form=boardForm(p), field=form.locator('input[name=name]');
      await r.goto(d.url,()=>shown(p.locator(C.addBoard)),'The Release project shows Add Board.');
      await r.click('Project header Add Board button',p.locator(C.addBoard),()=>shown(field),'The Add Board form and default Empty template appear.');
      await r.fill('Board name field',field,'Workflow','The board name field contains Workflow.');
      await r.click('Empty template picker',input(p,'Empty'),()=>shown(p.locator('#kanban')),'The template choices include Kanban.');
      await r.click('Kanban template option',p.locator('#kanban'),()=>shown(input(p,'Kanban')),'The form shows Kanban as the selected template.');
      await r.click('Add Board form submit button',form.locator('button[type=submit]'),()=>shown(list(p,'Todo')),'Workflow opens with its template lists.');
      const names=['Open','Todo','In Progress','To Test','Done'];
      await r.verify('Workflow list headings','The Kanban board contains the required Blocked list.',false,async()=>{
        for(const name of names) await shown(list(p,name)); await none(list(p,'Blocked'));
      },`The visible template lists are ${names.join(', ')}; Blocked is absent.`);
      return result('Kanban created a usable board, but its default lists did not contain the required Blocked list.','failed');
    },'spec_mismatch');

  add('A01','Drag a card ahead of another and retain its order','positive','passed',['drag_and_drop','visual_or_order','persistence_reload'],
    'Move Second parcel above First parcel within Inbox by dragging.', 'After refreshing, Inbox contains exactly Second parcel followed by First parcel.',
    ['Work contains Inbox with First parcel above Second parcel; both are visible.'],['Check the initial order, the reordered state, and the persisted order.'],
    async f=>{const d=await f.make();const l=await d.list('Inbox');await f.card(l,'First parcel');await f.card(l,'Second parcel',131072);return d;},async(r,d)=>{
      const p=r.page, current=row(p,'Inbox').locator(C.cardName), before=['First parcel','Second parcel'], after=[...before].reverse();
      const order=()=>current.evaluateAll(els=>els.map(el=>el.title));
      await r.goto(d.url,()=>expect.poll(order).toEqual(before),'Inbox shows First parcel above Second parcel.');
      await r.act('drag_and_drop','Position above First parcel in Inbox',{source:'Second parcel card in Inbox'},async()=>{
        const a=await cardBox(p,'Second parcel').boundingBox(),b=await cardBox(p,'First parcel').boundingBox();
        assert(a && b,'Both drag targets must be visible');
        await p.mouse.move(a.x+a.width/2,a.y+a.height/2);await p.mouse.down();
        try {
          await p.mouse.move(a.x+a.width/2,a.y+a.height/2-8,{steps:3});
          await p.mouse.move(b.x+b.width/2,b.y+Math.min(8,b.height/4),{steps:15});
          await p.waitForTimeout(250);
        } finally {await p.mouse.up();}
      },()=>expect.poll(order).toEqual(after),'Inbox now shows Second parcel above First parcel.');
      await r.reload(()=>expect.poll(order).toEqual(after),'The reordered cards remain in place after refresh.');
      await r.verify('Inbox card order','Exactly the two cards persist in the requested order.',true,()=>expect.poll(order).toEqual(after),'Inbox contains Second parcel, then First parcel, with no additional cards.');
      return result('The mouse drag changed the order and the exact two-card sequence survived reload.');
    });

  const archiveMembers = file => execFileSync('tar',['-tzf',file],{encoding:'utf8',timeout:5000,maxBuffer:64000}).trim().split(/\r?\n/);
  add('A02','Exclude a real attachment from a board export','negative','passed',['hover_or_context_menu','file_download','intermediate_assertion','custom_widget'],
    'Export Work while excluding attachments.', 'The downloaded archive is readable and retains the card and list data, but omits benchmark-note.txt even though the source card has it.',
    ['Work contains Inbox and Handover. Attach a synthetic file named benchmark-note.txt to Handover.'],
    ['Verify the source attachment exists before export.','Verify the downloaded archive includes the board records but not the attachment.'],
    async f=>{const d=await cardFixture(f);await f.post(`cards/${d.card.id}/attachments`,{file:{name:'benchmark-note.txt',mimeType:'text/plain',buffer:Buffer.from('Synthetic attachment for the benchmark.')}},true);return d;},async(r,d,f)=>{
      const p=r.page;
      await openBoard(r,d); await openCard(r,'Handover');
      await r.verify('Handover attachment','The source card has benchmark-note.txt attached.',true,()=>shown(text(p,'benchmark-note.txt')),'The source card displays benchmark-note.txt.');
      await openBoard(r,d);
      const link=p.locator(`a[href=${JSON.stringify(d.url)}]`).first();
      const boardRow=link.locator('xpath=ancestor::div[.//button[@title="Edit Board"]][1]');
      const edit=boardRow.locator('button[title="Edit Board"]');
      await r.act('hover','Work board entry in the sidebar',{},()=>boardRow.hover(),()=>shown(edit),'The Work sidebar row reveals the Edit Board button.');
      await r.click('Edit Board button in Work sidebar row',edit,()=>shown(button(p,'Export Board')),'The board actions include Export Board.');
      const checkbox=p.getByText(/skip attachments/i).locator('..').locator('input[type=checkbox]');
      await r.click('Export Board menu item',button(p,'Export Board'),()=>shown(checkbox),'Export options show Skip attachments.');
      await r.click('Skip attachments checkbox',checkbox,()=>expect(checkbox).toBeChecked(),'Skip attachments is checked.');
      let download;
      await r.act('click','Export Board confirmation button',{},async()=>{
        [download]=await Promise.all([p.waitForEvent('download'),button(p,'Export Board').click()]);
      },async()=>assert(download.suggestedFilename().endsWith('.tgz')),'The browser reports a .tgz board download.');
      const file=path.join(f.dir,'exported-board.tgz'); await download.saveAs(file);
      await r.verify('Downloaded board archive','A readable archive contains the board and card data but excludes benchmark-note.txt.',true,async()=>{
        assert(fs.statSync(file).size>0); const members=archiveMembers(file);
        for(const name of ['boards.csv','lists.csv','cards.csv']) assert(members.includes(name));
        assert(!members.some(m=>m.includes('benchmark-note.txt')||m.startsWith('attachments/')));
        const metadata=execFileSync('tar',['-xOzf',file,'attachments.csv'],{encoding:'utf8',timeout:5000,maxBuffer:64000});
        assert(!metadata.includes('benchmark-note.txt'));
      },'The archive is nonempty and readable; it includes boards.csv, lists.csv and cards.csv but no source attachment file or matching attachment record.');
      return result('The real source attachment was excluded without losing the board, list or card records.');
    });

  add('A03','Import a prepared archive into a separate project','positive','passed',['file_upload','custom_widget','multi_page','persistence_reload'],
    'Import the prepared archive into the Restore project as Recovered work.', 'Recovered work appears in Restore, and after re-opening it the Inbox list contains exactly one Handover card.',
    ['Restore is an empty project. Independently prepare a same-version archive from a separate source board with Inbox and Handover.'],
    ['The result belongs to Restore and its copied list and card remain after a refresh.'],
    async f=>{const d=await cardFixture(f); const target=await f.project('Restore');return {file:await f.archive(d.board),url:`/projects/${target.id}`};},async(r,d)=>{
      const p=r.page, form=boardForm(p), field=form.locator('input[name=name]'), fileInput=p.locator('input[type=file][accept=".tgz"]');
      await r.goto(d.url,()=>shown(p.locator(C.addBoard)),'The empty Restore project shows Add Board.');
      await r.click('Add Board button in Restore',p.locator(C.addBoard),()=>shown(field),'The Add Board form opens.');
      await r.fill('Board name field',field,'Recovered work','The board name field contains Recovered work.');
      await r.click('Import button in Add Board',byTitle(p,'Import'),()=>expect(fileInput).toBeAttached(),'The 4gaBoards import view has a .tgz file input.');
      await r.act('upload_file','4gaBoards archive file input',{fixture_file:'fixture-board.tgz'},()=>fileInput.setInputFiles(d.file),
        ()=>shown(text(p,'fixture-board.tgz')),'The import form displays fixture-board.tgz.');
      await r.verify('Import membership options','Project managers and non-existing users are excluded from the import.',true,async()=>{
        for (const label of ['Add project managers','Create accounts for non-existing users']) {
          const setting=text(p,label).locator('xpath=preceding-sibling::*[1]').locator('input[type=checkbox]');
          await shown(setting); await expect(setting).not.toBeChecked();
        }
      },'Add project managers and Create accounts for non-existing users are both unchecked.');
      await r.click('Import Board submit button',button(p,'Import Board'),()=>shown(cards(p,'Handover')),'The imported board opens and Handover appears in Inbox.');
      const restored=new URL(p.url()).pathname;
      await r.goto(d.url,()=>shown(p.locator(`a[href=${JSON.stringify(restored)}]`).filter({has:text(p,'Recovered work')}).first()),'The Restore project contains a link to Recovered work.');
      await r.goto(restored,()=>shown(cards(p,'Handover')),'Re-opening Recovered work shows Handover.');
      await r.reload(()=>shown(cards(p,'Handover')),'Handover remains visible after refreshing.');
      await r.verify('Recovered work Inbox','The imported Inbox holds exactly one Handover card.',true,()=>expect(row(p,'Inbox').locator(C.cardName+title('Handover'))).toHaveCount(1),'The restored Inbox contains exactly one Handover card.');
      return result('Recovered work belonged to Restore and retained the imported Inbox and Handover after reopening and refreshing.');
    });

  add('A04','A comment-only viewer can contribute without editing the card','permission','passed',['multi_role','multi_page','modal_dialog','intermediate_assertion','persistence_reload'],
    'As a viewer with commenting permission, add the comment "Pickup confirmed by the viewer." to Handover, without changing the card description.',
    'The viewer cannot edit the description, but the comment saves and remains visible after reopening the card.',
    ['Handover has the description Leave the parcel at reception. Give a temporary Viewer permission to comment on Work but not edit cards.'],
    ['Verify description editing is unavailable before commenting.','Verify the new comment and unchanged description after reopening.'],
    async f=>{const d=await cardFixture(f,'Leave the parcel at reception.');return {...d,user:await f.viewer(d.board,true)};},async(r,d)=>{
      const p=r.page, original='Leave the parcel at reception.', comment='Pickup confirmed by the viewer.';
      await r.goto(d.url,()=>shown(cards(p,'Handover')),'The comment-only viewer can read Work.');
      await openCard(r,'Handover');
      await r.verify('Handover description permissions','The description is readable but its editing controls are absent.',true,async()=>{
        await shown(text(p,original)); await none(byTitle(p,'Edit Description'));
      },'The description is visible and there is no Edit description button.');
      const commentEditor=p.getByPlaceholder(/^Enter comment/);
      await r.click('Visible Add comment button in Actions',p.locator('button[title="Add comment"]').filter({hasText:'Add comment'}),()=>shown(commentEditor),'The comment editor opens for the viewer.');
      await r.fill('Comment editor',commentEditor,comment,`The editor contains '${comment}'.`);
      await r.click('Comment Save button',button(p,'Save'),()=>shown(text(p,comment)),'The new comment appears in the card discussion.');
      await r.goto(d.url,()=>shown(cards(p,'Handover')),'Work is open and Handover is visible.');
      await openCard(r,'Handover');
      await r.verify('Saved comment and card description','The viewer comment persists and the description remains unchanged.',true,async()=>{
        await shown(text(p,comment));await shown(text(p,original));await none(byTitle(p,'Edit Description'));
      },'The saved comment and original description are both visible, with no edit control for the description.');
      return result('The viewer could save a comment but not edit the card description. The two values were confirmed after reopening.');
    },null,'boards_comment_viewer');

  add('A05','Detect a missing destination label in a handoff workflow','defect_check','failed',['custom_widget','multi_page','intermediate_assertion','persistence_reload'],
    'Hand off Handover from Work to the Received list on Fulfilment.',
    'Work no longer contains Handover, Fulfilment shows it once in Received, and the handoff applies the Ready label automatically.',
    ['Work contains Handover in Inbox. Fulfilment belongs to the same project, has an empty Received list, and offers the Ready label without assigning it to Handover.'],
    ['Verify the card is absent from the loaded source board immediately after the move.','Verify the card is in Received and check for the required Ready label.'],
    async f=>{const d=await cardFixture(f);const b=await f.post(`projects/${d.p.id}/boards`,{name:'Fulfilment',position:131072,isGithubConnected:false});
      await f.post(`boards/${b.id}/lists`,{name:'Received',position:65536,isCollapsed:false});
      await f.post(`boards/${b.id}/labels`,{name:'Ready',color:'berry-red'});
      return {...d,destination:`/boards/${b.id}`};},async(r,d)=>{
      const p=r.page, dropdown=name=>p.locator(`[class*="Dropdown_dropdownItem"][name=${JSON.stringify(name)}]`);
      const menu=cardBox(p,'Handover').locator('xpath=ancestor::div[contains(@class,"Card_card__")][1]').locator('button[title="Edit Card"]');
      await r.goto(d.url,()=>shown(cards(p,'Handover')),'Handover is visible in Work.');
      await r.click('Edit Card for Handover',menu,()=>shown(button(p,'Move Card')),'The card menu shows Move Card.');
      await r.click('Move Card menu item',button(p,'Move Card'),()=>shown(p.locator('input[name=boardId]')),'The move form shows a board selector.');
      await r.click('Board selector in Move Card',p.locator('input[name=boardId]'),()=>shown(dropdown('Fulfilment')),'The board options include Fulfilment.');
      await r.click('Fulfilment board option',dropdown('Fulfilment'),()=>shown(p.locator('input[name=listId]')),'The move form offers the destination list selector.');
      await r.click('List selector in Move Card',p.locator('input[name=listId]'),()=>shown(dropdown('Received')),'The destination options include Received.');
      await r.click('Received list option',dropdown('Received'),()=>shown(button(p,'Move')),'The move form has an available confirmation button.');
      await r.click('Move confirmation button',button(p,'Move'),()=>none(p.locator('input[name=boardId]')),'The Move Card dialog closes after submission.');
      await r.goto(d.url,()=>shown(list(p,'Inbox')),'The source board reloads and Inbox is visible.');
      await r.verify('Source Work Inbox','Work no longer contains Handover.',true,()=>none(cards(p,'Handover')),'Work is loaded and no Handover card appears.');
      await r.goto(d.destination,()=>shown(cards(p,'Handover')),'Fulfilment loads with Handover.');
      await r.verify('Destination Received list','Received contains exactly one Handover.',true,()=>expect(row(p,'Received').locator(C.cardName+title('Handover'))).toHaveCount(1),'Received contains exactly one Handover card.');
      await openCard(r,'Handover');
      await r.verify('Labels applied to Handover','The Ready label was automatically applied by the handoff.',false,async()=>{
        const modal=p.locator('[class*="CardModal_flexContainer"]');
        await shown(modal.locator(C.cardModalTitle)); await none(modal.getByText('Ready',{exact:true}));
      },'Handover is present on Fulfilment, but the required Ready label does not appear in its card details.');
      return result('The move persisted, but the destination workflow did not automatically apply its Ready label.','failed');
    },'spec_mismatch');

  return cases;
};
