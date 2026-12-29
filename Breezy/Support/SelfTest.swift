import AppKit
import BreezyKit
import IOSurface

/// -BreezySelfTest <check>: the UI tests' scenarios driven in-process with synthetic events, for
/// when XCUITest cannot run (it cannot activate the app while the screen is locked). Prints PASS,
/// FAIL with a reason, or SKIP when it could not look, and quits with 0, 1 or 2. scripts/selftest.sh
/// runs them all.
enum SelfTest {
  static func run(_ name: String, _ wc: BoardWindowController) {
    let d = Driver(wc)
    // a check that blocks the main thread still ends
    Thread.detachNewThread {
      Thread.sleep(forTimeInterval: 60)
      let sheet = (d.window.attachedSheet ?? NSApp.modalWindow).map { w in
        (w.contentView?.subviews ?? []).compactMap { ($0 as? NSTextField)?.stringValue }.joined(separator: " | ")
      }
      print("FAIL \(name): timed out\(sheet.map { "; sheet: " + $0 } ?? "")")
      fflush(stdout)
      exit(1)
    }
    switch name {
    case "drag-into-lane": dragIntoLane(d)
    case "drop-on-top": dropOnTop(d)
    case "drop-follow": MainActor.assumeIsolated { dropFollow(d) }
    case "press-ends-edit": MainActor.assumeIsolated { pressEndsEdit(d) }
    case "boards-rename": MainActor.assumeIsolated { boardsRename(d) }
    case "boards-rename-stays": MainActor.assumeIsolated { boardsRenameStays(d) }
    case "space-dialogs": MainActor.assumeIsolated { spaceDialogs(d) }
    case "edit-ended-behind": MainActor.assumeIsolated { editEndedBehind(d) }
    case "new-lane": MainActor.assumeIsolated { newLane(d) }
    case "type-on-card": MainActor.assumeIsolated { typeOnCard(d) }
    case "board-keys": MainActor.assumeIsolated { boardKeys(d) }
    case "paste-from-list": MainActor.assumeIsolated { pasteFromList(d) }
    case "cut-goes": MainActor.assumeIsolated { cutGoes(d) }
    case "board-menus": MainActor.assumeIsolated { boardMenus(d) }
    case "context-menu": MainActor.assumeIsolated { contextMenu(d) }
    case "keys-and-piles": keysAndPiles(d)
    case "create-type-undo": createTypeUndo(d)
    case "close-while-editing": closeWhileEditing(d)
    case "close-blank-card": closeBlankCard(d)
    case "turn-and-tab": turnAndTab(d)
    case "zoom-and-state": zoomAndState(d)
    case "zoom-keys": MainActor.assumeIsolated { zoomKeys(d) }
    case "boards-back": MainActor.assumeIsolated { boardsBack(d) }
    case "rename-undo": MainActor.assumeIsolated { renameUndo(d) }
    case "inactive-ring": MainActor.assumeIsolated { inactiveRing(d) }
    case "spelling": MainActor.assumeIsolated { spelling(d) }
    case "text-menus": MainActor.assumeIsolated { textMenus(d) }
    case "delete-return": MainActor.assumeIsolated { deleteReturn(d) }
    case "reopens": MainActor.assumeIsolated { reopens(d) }
    case "board-swap": MainActor.assumeIsolated { boardSwap(d) }
    case "two-windows": MainActor.assumeIsolated { twoWindows(d) }
    case "list-windows": MainActor.assumeIsolated { listWindows(d) }
    case "board-list": MainActor.assumeIsolated { boardList(d) }
    case "first-sync": MainActor.assumeIsolated { firstSync(d) }
    case "new-cards": MainActor.assumeIsolated { newCards(d) }
    case "next-new": MainActor.assumeIsolated { nextNew(d) }
    case "find-back": findBack(d)
    case "undo-follow": MainActor.assumeIsolated { undoFollow(d) }
    case "lane-line": MainActor.assumeIsolated { laneLine(d) }
    case "find-lane-title": MainActor.assumeIsolated { findLaneTitle(d) }
    case "find-long": findLong(d)
    case "find-closed": MainActor.assumeIsolated { findClosed(d) }
    case "find-keys": findKeys(d)
    case "way-back": MainActor.assumeIsolated { wayBack(d) }
    case "find-renamed": MainActor.assumeIsolated { findRenamed(d) }
    case "find-esc": MainActor.assumeIsolated { findEsc(d) }
    case "find-undo": MainActor.assumeIsolated { findUndo(d) }
    case "card-heights": cardHeights(d)
    case "zoom-sharp": zoomSharp(d)
    case "grid-dots": gridDots(d)
    case "caret-click": caretClick(d)
    case "edit-in-place": editInPlace(d)
    case "notes-below-title": notesBelowTitle(d)
    case "links": MainActor.assumeIsolated { links(d) }
    case "frames": MainActor.assumeIsolated { frames(d) }
    case "taken-events": MainActor.assumeIsolated { takenEvents(d) }
    case "replay": MainActor.assumeIsolated { replay(d) }
    case "gesture-marks": MainActor.assumeIsolated { gestureMarks(d) }
    case "bounded-board": boundedBoard(d)
    case "bounded-rests": MainActor.assumeIsolated { boundedRests(d) }
    case "fades": MainActor.assumeIsolated { fades(d) }
    case "diagonal-pan": diagonalPan(d)
    case "people": people(d)
    case "offline": MainActor.assumeIsolated { offline(d) }
    case "pointer-name": MainActor.assumeIsolated { pointerName(d) }
    case "other-above": MainActor.assumeIsolated { otherAbove(d) }
    default: finish(name, "unknown check")
    }
  }

  /// A double-click in the list opens the board in one more window, the list's window keeping the one it had, and leaves
  /// its name alone; so it does on the board shown. A slow click on the selected name,
  /// or Return, renames, and after Esc out of it a click followed by ↑ does not. Esc puts the stored name back, and after
  /// a rename by Return or Tab the list has the keyboard. Its clicks go through the app's queue, as AppKit reads the
  /// event it is handling. The context menu's Rename names the row clicked, the window keeping its board; a window closed
  /// during a rename keeps what was typed. Each new window lies clear of those there, in sight as a whole.
  @MainActor private static func boardsRename(_ d: Driver) {
    let name = "boards-rename", boards = BoardsDriver(d), w = boards.window, o = boards.outline
    let editing = boards.editing, stroke = boards.stroke, enter = boards.enter
    func click(_ clicks: Int = 1) {
      let p = o.convert(NSPoint(x: o.frameOfCell(atColumn: 0, row: 1).minX + 14, y: o.rect(ofRow: 1).midY), to: nil)
      for type in [NSEvent.EventType.leftMouseDown, .leftMouseUp] {
        NSApp.postEvent(NSEvent.mouseEvent(with: type, location: p, modifierFlags: [], timestamp: ProcessInfo.processInfo.systemUptime,
          windowNumber: w.windowNumber, context: nil, eventNumber: 0, clickCount: clicks, pressure: 1)!, atStart: false)
      }
    }
    func shown() -> String { (o.view(atColumn: 0, row: 1, makeIfNecessary: false) as? NSTableCellView)?.textField?.stringValue ?? "" }
    let store = Library.shared.spaces.local.store, mine = d.wc.boardID!, other = store.createBoard(title: "Other")
    func title() -> String { store.title(of: mine) ?? "" }
    // past the time in which a second click makes it a double-click
    let slow = NSEvent.doubleClickInterval + 0.5, gap = NSEvent.doubleClickInterval * 0.8
    var steps: [(Double, @MainActor () -> Void)] = []
    for selected in [false, true] {
      steps.append((slow, {
        Library.shared.open(selected ? mine : other, in: d.wc)
        w.makeFirstResponder(o)
        click()
      }))
      steps.append((gap, { click(2) }))
      steps.append((slow, {
        if editing() { finish(name, "a double-click, selected before \(selected), left the name in editing") }
        guard let wc = NSApp.orderedWindows.first(where: \.isVisible)?.windowController as? BoardWindowController, wc.boardID == mine else {
          finish(name, "a double-click, selected before \(selected), did not bring the board to the front")
        }
        if wc === d.wc || d.wc.boardID != (selected ? mine : other) { finish(name, "a double-click, selected before \(selected), left the list’s window with \(d.window.title)") }
        wc.close()
      }))
    }
    steps.append((0, { w.makeFirstResponder(o); click() }))
    steps.append((slow, {
      if !editing() { finish(name, "a slow click on the selected name did not rename it") }
      w.makeFirstResponder(o)
      stroke("\r", 36)
    }))
    steps.append((0.3, {
      if !editing() { finish(name, "Return did not rename the selected board") }
      stroke("\u{1b}", 53)
    }))
    steps.append((slow, {
      if editing() { finish(name, "Esc did not end the rename") }
      click()
    }))
    // before a second click would make it a double-click; AppKit edits an editable name of itself then
    steps.append((0.1, { stroke("\u{F700}", 126) }))
    steps.append((slow, {
      if editing() { finish(name, "after Esc out of a rename, a click on the name and ↑ at once left a name in editing") }
      o.selectRowIndexes([1], byExtendingSelection: false)
      stroke("\r", 36)
    }))
    var stored = ""
    steps.append((0.3, {
      stored = title()
      enter("QQ")
    }))
    // the row has been laid out with what was typed
    steps.append((0.5, { stroke("\u{1b}", 53) }))
    steps.append((0.3, {
      if shown() != stored { finish(name, "Esc out of a rename left “\(shown())” showing for “\(stored)”") }
      stroke("\r", 36)
    }))
    steps.append((0.3, {
      let from = (w.firstResponder as? NSTextView)?.string ?? "nothing"
      if from != stored { finish(name, "the rename after Esc out of one began from “\(from)”, not “\(stored)”") }
    }))
    for (key, chars, code) in [("Return", "\r", 36), ("Tab", "\t", 48)] as [(String, String, UInt16)] {
      steps.append((0.3, {
        enter("By " + key)
        stroke(chars, code)
      }))
      steps.append((0.3, {
        if title() != "By " + key || shown() != title() { finish(name, "a rename by \(key) stored “\(title())” and shows “\(shown())”") }
        if w.firstResponder !== o { finish(name, "after a rename by \(key) the list has no keyboard") }
        stroke("\r", 36)
      }))
      steps.append((0.3, { if !editing() { finish(name, "Return after a rename by \(key) did not rename again") } }))
    }
    var third = "", windows: [NSWindow] = []
    let row = { (id: String) in (0..<o.numberOfRows).first { (o.item(atRow: $0) as? BoardsViewController.Row)?.board?.id == id } ?? -1 }
    steps.append((0.3, {
      stroke("\u{1b}", 53)
      third = store.createBoard(title: "Third")
      Library.shared.open(mine, in: d.wc)
      let area = w.screen!.visibleFrame
      w.setFrame(area, display: true)
      windows = [w]
      for id in [other, third] {
        w.orderFront(nil)
        guard let new = Library.shared.open(id)?.window else { finish(name, "no window of its own") }
        if !area.contains(new.frame) { finish(name, "a new window at \(new.frame) is not all in \(area)") }
        for old in windows where abs(old.frame.minX - new.frame.minX) < 20 || abs(old.frame.maxY - new.frame.maxY) < 20 {
          finish(name, "a new window at \(new.frame) lies over the one at \(old.frame)")
        }
        windows.append(new)
      }
    }))
    steps.append((0.5, {
      w.makeKeyAndOrderFront(nil)
      let p = o.convert(NSPoint(x: o.bounds.midX, y: o.rect(ofRow: row(third)).midY), to: nil)
      let press = NSEvent.mouseEvent(with: .rightMouseDown, location: p, modifierFlags: [], timestamp: ProcessInfo.processInfo.systemUptime,
        windowNumber: w.windowNumber, context: nil, eventNumber: 0, clickCount: 1, pressure: 1)!
      guard let menu = o.menu(for: press) else { finish(name, "no context menu") }
      boards.list.menuNeedsUpdate(menu)
      let i = menu.indexOfItem(withTitle: "Rename")
      if i < 0 { finish(name, "a board’s menu has \(menu.items.map(\.title))") }
      menu.performActionForItem(at: i)
    }))
    steps.append((0.3, {
      let text = (w.firstResponder as? NSTextView)?.string
      if text != "Third" { finish(name, "the menu’s Rename has “\(text ?? "no field")” in editing") }
      enter("From the menu")
      shot(d, "menu-rename")
      stroke("\r", 36)
    }))
    steps.append((0.3, {
      if store.title(of: third) != "From the menu" { finish(name, "the menu’s Rename stored “\(store.title(of: third) ?? "")”") }
      if d.wc.boardID != mine || o.selectedRow != row(mine) { finish(name, "the menu’s Rename left \(d.window.title) shown and row \(o.selectedRow) marked") }
      stroke("\r", 36)
    }))
    steps.append((0.3, {
      enter("Typed at the close")
      w.performClose(nil)
      if w.isVisible { finish(name, "the window does not close during a rename") }
      if title() != "Typed at the close" { finish(name, "a window closed during a rename stored “\(title())”") }
    }))
    steps.append((0.3, { finish(name, nil) }))
    func next() {
      let (wait, step) = steps.removeFirst()
      d.later(wait) { MainActor.assumeIsolated { step(); if !steps.isEmpty { next() } } }
    }
    next()
  }

  /// What arrives from someone else during a rename in the list leaves it open with what was typed, and shows once
  /// it ends, by Return or Esc; + and − end it first. Each case is told, not only the first to fail. The others' changes are
  /// made in the store, as the list hears of theirs and its own alike.
  @MainActor private static func boardsRenameStays(_ d: Driver) {
    let boards = BoardsDriver(d), o = boards.outline, store = Library.shared.spaces.local.store
    let mine = store.boards[0].id
    var failures: [String] = []
    func open(_ what: String, _ typed: String) {
      let text = (boards.window.firstResponder as? NSTextView)?.string
      if !boards.editing() || text != typed { failures.append("\(what) left “\(text ?? "no field")” in editing, not “\(typed)”") }
    }
    func ended(_ what: String, names: [String], selected: String?) {
      let shown = (0..<o.numberOfRows).compactMap { i in
        (o.item(atRow: i) as? BoardsViewController.Row)?.board == nil ? nil : (o.view(atColumn: 0, row: i, makeIfNecessary: true) as? NSTableCellView)?.textField?.stringValue
      }
      let chosen = (o.item(atRow: o.selectedRow) as? BoardsViewController.Row)?.board?.title
      if store.boards.map(\.title) != names { failures.append("\(what) stored \(store.boards.map(\.title)), not \(names)") }
      if shown != names { failures.append("\(what) shows \(shown), not \(names)") }
      if chosen != selected { failures.append("\(what) left “\(chosen ?? "nothing")” selected, not “\(selected ?? "nothing")”") }
      if boards.window.firstResponder !== o { failures.append("\(what) left the list without the keyboard") }
    }
    var steps: [@MainActor () -> Void] = []
    /// Renames `mine` to `typed`, or leaves the name when nil, and takes `then` in turn.
    func rename(_ typed: String?, _ then: (@MainActor () -> Void)...) {
      steps.append {
        boards.window.makeFirstResponder(o)
        let i = (0..<o.numberOfRows).first { (o.item(atRow: $0) as? BoardsViewController.Row)?.board?.id == mine }
        o.selectRowIndexes([i ?? 0], byExtendingSelection: false)
        boards.stroke("\r", 36)
      }
      if let typed { steps.append { boards.enter(typed) } }
      steps += then
    }
    let enterKey = { @MainActor in boards.stroke("\r", 36) }, esc = { @MainActor in boards.stroke("\u{1b}", 53) }
    rename("Mi", { store.createBoard(title: "Another") }, { open("a board from someone else", "Mi"); boards.enter("ne") }, enterKey,
      { ended("Return after a board from someone else", names: ["Another", "Mine"], selected: "Mine") })
    rename("Mi", { store.renameBoard(mine, "A") }, { open("a rename by someone else", "Mi") }, esc,
      { ended("Esc after a rename by someone else", names: ["A", "Another"], selected: "A") })
    rename(nil, { store.renameBoard(mine, "Theirs") }, enterKey,
      { ended("Return on an untouched name after a rename by someone else", names: ["Another", "Theirs"], selected: "Theirs") })
    rename("Mine", { store.renameBoard(mine, "B") }, enterKey,
      { ended("Return after a rename by someone else", names: ["Another", "Mine"], selected: "Mine") })
    // the new board's name is ready to be typed
    rename("Plus", { boards.press("New Board") }, { open("+", "New Board") }, esc, { ended("+", names: ["Another", "New Board", "Plus"], selected: "New Board") })
    rename("Minus", { boards.press("Delete Board") }, {
      ended("−", names: ["Another", "Minus", "New Board"], selected: "Minus")
      if let sheet = boards.window.attachedSheet { boards.window.endSheet(sheet, returnCode: .cancel) } else { failures.append("− asked nothing") }
    })
    rename("Quit", {
      Library.shared.quit()
      if !store.boards.map(\.title).contains("Quit") { failures.append("a quit during a rename stored \(store.boards.map(\.title)), without “Quit”") }
    })
    rename("Gone", { store.deleteBoard(mine) }, { open("the board’s deletion by someone else", "Gone") }, enterKey,
      { ended("Return after the board’s deletion by someone else", names: ["Another", "New Board"], selected: nil) })
    func next() {
      if steps.isEmpty { finish("boards-rename-stays", failures.isEmpty ? nil : failures.joined(separator: "; ")) }
      let step = steps.removeFirst()
      d.later(0.3) { MainActor.assumeIsolated { step(); next() } }
    }
    next()
  }

  /// New Space has no Create without a name, and both dialogs label their fields; after a wrong entry the same one is
  /// there again with what was typed, saying what is wrong.
  @MainActor private static func spaceDialogs(_ d: Driver) {
    let name = "space-dialogs"
    let last = UserDefaults.standard.string(forKey: "BreezyLastServer")
    var failures: [String] = []
    func views(_ v: NSView) -> [NSView] { [v] + v.subviews.flatMap(views) }
    func shown() -> [NSView] { NSApp.modalWindow.map { views($0.contentView!) } ?? [] }
    func texts() -> [String] { shown().compactMap { ($0 as? NSTextField).flatMap { $0.isEditable ? nil : $0.stringValue } } }
    func fields() -> [NSTextField] { shown().compactMap { ($0 as? NSTextField).flatMap { $0.isEditable ? $0 : nil } } }
    func button(_ title: String) -> NSButton? { shown().lazy.compactMap { $0 as? NSButton }.first { $0.title == title } }
    func type(_ i: Int, _ text: String) {
      guard fields().indices.contains(i), let window = NSApp.modalWindow else { return failures.append("no field \(i)") }
      window.makeFirstResponder(fields()[i])
      let editor = window.firstResponder as? NSTextView
      editor?.selectAll(nil)
      editor?.insertText(text, replacementRange: NSRange(location: NSNotFound, length: 0))
    }
    func says(_ what: String, _ expected: [String]) {
      for e in expected where !texts().contains(where: { $0.contains(e) }) { failures.append("\(what): no “\(e)” in \(texts())") }
    }
    func kept(_ what: String, _ typed: [String]) {
      if fields().map(\.stringValue) != typed { failures.append("\(what): the fields hold \(fields().map(\.stringValue)), not \(typed)") }
    }
    let spaces = { Library.shared.spaces.spaces.map(\.name) }
    var steps: [@MainActor () -> Void] = [
      {
        says("New Space", ["Name", "Server"])
        if button("Create")?.isEnabled != false { failures.append("Create is on without a name") }
        type(0, "  ")
        if button("Create")?.isEnabled != false { failures.append("Create is on for a name of spaces") }
        type(0, "Home")
        type(1, "example.com")
        button("Create")?.performClick(nil)
      },
      {
        says("after a wrong address", ["That isn’t a server address"])
        kept("after a wrong address", ["Home", "example.com"])
        type(1, "http://localhost:9/sync.php")
        button("Create")?.performClick(nil)
      },
      {
        if spaces() != ["Home"] { failures.append("Create made \(spaces()), not Home") }
        RunLoop.main.perform { MainActor.assumeIsolated { (NSApp.delegate as! AppDelegate).joinSpace(nil) } }
      },
      {
        says("Join Space", ["Invite link"])
        type(0, "not a link")
        button("Join")?.performClick(nil)
      },
      {
        says("after a wrong link", ["That isn’t an invite link"])
        kept("after a wrong link", ["not a link"])
        button("Cancel")?.performClick(nil)
      },
      {
        if NSApp.modalWindow != nil { failures.append("Cancel left a dialog") }
        UserDefaults.standard.set(last, forKey: "BreezyLastServer")
        finish(name, failures.isEmpty ? nil : failures.joined(separator: "; "))
      },
    ]
    // a timer of the run loop, as the main queue waits for the block that opened a dialog
    let timer = Timer(timeInterval: 0.5, repeats: true) { _ in MainActor.assumeIsolated { if !steps.isEmpty { steps.removeFirst()() } } }
    RunLoop.main.add(timer, forMode: .common)
    RunLoop.main.add(timer, forMode: .modalPanel)
    RunLoop.main.perform { MainActor.assumeIsolated { (NSApp.delegate as! AppDelegate).newSpace(nil) } }
  }

  /// ⌘Z and ⇧⌘Z go to what they change out of sight.
  @MainActor private static func undoFollow(_ d: Driver) {
    let name = "undo-follow"
    func away() { d.wc.place(origin: .zero, zoom: 1) }
    func shown() -> Bool { d.canvas.visibleRect.contains(d.canvas.doc(d.canvas.drawnRect(d.board.cards[0]))) }
    away()
    if shown() { finish(name, "the card is in sight from the start") }
    d.model.perform("Colour") { $0.setColor(["far"], 2) }
    var steps: [(mods: NSEvent.ModifierFlags, what: String)] = [(.command, "⌘Z"), ([.command, .shift], "⇧⌘Z")]
    func next() {
      guard !steps.isEmpty else { finish(name, nil) }
      let (mods, what) = steps.removeFirst()
      away()
      // the undo manager closes its group at the next event
      d.later(0.3) { MainActor.assumeIsolated { () -> Void in
        d.key("z", code: 6, mods: mods)
        d.later(1.5) { MainActor.assumeIsolated { () -> Void in
          if !shown() { finish(name, "after \(what) the card it changed is out of sight") }
          next()
        } }
      } }
    }
    next()
  }

  /// Writing on a card at the board's edge pans to it; after it the board goes back to where it was, once for cards
  /// written one after another, but not where its person scrolled meanwhile (R9).
  @MainActor private static func wayBack(_ d: Driver) {
    let name = "way-back"
    let view = d.canvas.visibleRect.size
    func at() -> NSPoint { d.canvas.showing.origin }
    func text(_ id: String, _ s: String) {
      // a click in the editor would wait for its mouse-up in the app's queue
      if d.canvas.editingID != id {
        let c = d.board.card(id)!
        d.doubleClick(NSPoint(x: c.x + 20, y: c.y + 12))
      }
      guard let e = d.canvas.editing, e.id == id else { finish(name, "a double-click did not open \(id)") }
      e.view.selectAll(nil)
      e.view.insertText(s, replacementRange: e.view.selectedRange())
    }
    let long = "Low" + String(repeating: "\nmore", count: 8)
    let ways: [(what: String, write: @MainActor () -> Void, stays: Bool)] = [
      ("a card longer and short again", { text("low", long); text("low", "Low") }, false),
      ("two cards, one after another", { text("low", long); text("top", "Top") }, false),
      ("the same with less motion", { Spring.less = true; text("low", long); text("top", "Top") }, false),
      ("a card scrolled away from", {
        text("low", long)
        let clip = d.wc.scrollView.contentView
        clip.scroll(to: NSPoint(x: clip.bounds.minX, y: clip.bounds.minY + 60))
        text("low", "Low")
      }, true),
    ]
    func next(_ i: Int) {
      guard i < ways.count else { finish(name, nil) }
      let (what, write, stays) = ways[i]
      let from = NSPoint(x: -48, y: d.board.card("low")!.y + 48 + 24 - view.height)
      d.model.perform("Edit") { $0.cards[1].text = "Low" }
      d.wc.place(origin: from, zoom: 1)
      d.later(0.5) { MainActor.assumeIsolated { () -> Void in
        let start = at()
        write()
        let there = at()
        if there.y < start.y + 40 { finish(name, "\(what): writing panned from \(start) to \(there) only") }
        d.key("\u{1b}", code: 53)
        if d.canvas.editing != nil { finish(name, "\(what): Esc left the editor open, \(String(describing: d.window.firstResponder)) having the keyboard") }
        d.later(0.3) { MainActor.assumeIsolated { () -> Void in
          if at() != there { finish(name, "\(what): 0.3 s after, the board is at \(at()), not still at \(there)") }
          d.later(2) { MainActor.assumeIsolated { () -> Void in
            let want = stays ? there : start, now = at()
            if abs(now.x - want.x) > 1 || abs(now.y - want.y) > 1 { finish(name, "\(what): from \(start) by \(there) the board came to \(now)") }
            next(i + 1)
          } }
        } }
      } }
    }
    next(0)
  }

  /// A lane made narrower or wider shows its header as it would draw it afresh, the line under its name among it.
  @MainActor private static func laneLine(_ d: Driver) {
    let name = "lane-line"
    skipUnlessVisible(name, d)
    let header = d.canvas.laneViews["l"]!.subviews.first { $0 is LaneHeaderView }!
    d.wc.place(origin: NSPoint(x: -48, y: -48), zoom: 1)
    var widths = [240.0, 432.0]
    func next() {
      guard !widths.isEmpty else { finish(name, nil) }
      let w = widths.removeFirst()
      d.model.perform("Resize Lane") { $0.lanes[0].w = w }
      d.later(1) { MainActor.assumeIsolated { () -> Void in
        let shown = d.image()
        header.needsDisplay = true
        d.later(1) { MainActor.assumeIsolated { () -> Void in
          let n = d.differing(shown, d.image(), in: NSRect(x: 0, y: 0, width: 432, height: Metrics.laneHeader), by: 0.02)
          if n > 0 { finish(name, "a lane made \(Int(w)) wide shows \(n) pixels of its header unlike one drawn now") }
          next()
        } }
      } }
    }
    d.later(1) { MainActor.assumeIsolated { next() } }
  }

  /// Find marks a lane's title where it is drawn, in spaced capitals.
  @MainActor private static func findLaneTitle(_ d: Driver) {
    let title = d.board.lanes[0].title, index = SearchIndex(d.board)
    let origin = d.canvas.textLayout(index.entries[0])!.2.x
    for word in [title, "Dach"] {
      let at = (title as NSString).range(of: word)
      let mark = d.canvas.textRects(index.entries[0], at).reduce(NSRect.null) { $0.union($1) }
      let from = Typo.laneTitle((title as NSString).substring(to: at.location)).size().width
      let width = Typo.laneTitle(word).size().width
      if abs(mark.minX - origin - from) > 2 || abs(mark.width - width) > 2 {
        finish("find-lane-title", "“\(word)” is marked \(mark.width) wide from \(mark.minX - origin), drawn \(width) wide from \(from)")
      }
    }
    finish("find-lane-title", nil)
  }

  /// The sheet for an edit ended from outside waits for its window while another board's is in front, and while a dialog
  /// has the keys over it.
  @MainActor private static func editEndedBehind(_ d: Driver) {
    let name = "edit-ended-behind", doc = d.wc.document as! BoardDocument
    let other = Library.shared.open(Library.shared.spaces.local.store.createBoard(title: "Other"))!.window!
    func goTo(_ then: @escaping @MainActor () -> Void) {
      d.window.makeKeyAndOrderFront(nil)
      // an app not in front has no key window to make
      if !d.window.isKeyWindow { NotificationCenter.default.post(name: NSWindow.didBecomeKeyNotification, object: d.window) }
      d.later(0.5) { MainActor.assumeIsolated { then() } }
    }
    func overDialog() {
      var steps: [@MainActor () -> Void] = [
        {
          if NSApp.modalWindow == nil { finish(name, "New Space did not open") }
          doc.binding.blocked(d.board, false)
        },
        {
          if d.window.attachedSheet != nil { finish(name, "the sheet came up under New Space") }
          NSApp.abortModal()
        },
        {
          goTo {
            finish(name, d.window.attachedSheet == nil ? "no sheet once New Space was closed" : nil)
          }
        },
      ]
      // a timer of the run loop, as the main queue waits for the block that opened a dialog
      let timer = Timer(timeInterval: 0.5, repeats: true) { _ in MainActor.assumeIsolated { if !steps.isEmpty { steps.removeFirst()() } } }
      RunLoop.main.add(timer, forMode: .common)
      RunLoop.main.add(timer, forMode: .modalPanel)
      RunLoop.main.perform { MainActor.assumeIsolated { (NSApp.delegate as! AppDelegate).newSpace(nil) } }
    }
    d.later(0.5) { MainActor.assumeIsolated { () -> Void in
      doc.binding.blocked(d.board, false)
      d.later(0.5) { MainActor.assumeIsolated { () -> Void in
        if d.window.attachedSheet != nil { finish(name, "the sheet came up on the window behind") }
        if NSApp.orderedWindows.first(where: \.isVisible) !== other { finish(name, "the window behind came to the front") }
        goTo {
          guard let sheet = d.window.attachedSheet else { finish(name, "no sheet once its window was gone to") }
          d.window.endSheet(sheet)
          d.later(0.5) { MainActor.assumeIsolated { overDialog() } }
        }
      } }
    } }
  }

  /// A check of pixels needs the window on screen; behind a locked or sleeping screen nothing is drawn to compare.
  static func skipUnlessVisible(_ name: String, _ d: Driver) {
    guard !d.window.occlusionState.contains(.visible) else { return }
    print("SKIP \(name): the window is out of sight, so nothing is drawn to check")
    fflush(stdout)
    exit(2)
  }

  static func finish(_ name: String, _ failure: String?) -> Never {
    let line = failure.map { "FAIL \(name): \($0)" } ?? "PASS \(name)"
    print(line)
    fflush(stdout)
    // for the UI tests, which cannot read the app's output
    if let out = UserDefaults.standard.string(forKey: "BreezySelfTestOut") { try? line.write(toFile: out, atomically: true, encoding: .utf8) }
    exit(failure == nil ? 0 : 1)
  }

  /// After a zoom in and back, every visible card shows a bitmap drawn at the current scale, not
  /// the stretched one that stood in while it was drawn.
  private static func zoomSharp(_ d: Driver) {
    let name = "zoom-sharp"
    skipUnlessVisible(name, d)
    let centre = NSPoint(x: 264, y: 180)
    func check(_ zoom: CGFloat, then next: @escaping () -> Void) {
      d.wc.place(origin: NSPoint(x: centre.x - 450 / zoom, y: centre.y - 300 / zoom), zoom: zoom)
      d.later(0.8) {
        let scale = d.window.backingScaleFactor * zoom
        let shown = d.canvas.cardLayers.values.filter { $0.frame.intersects(d.canvas.visibleRect) }
        if shown.count < 6 { finish(name, "\(shown.count) cards on screen at \(zoom), want 6") }
        for l in shown {
          guard let s = (l.contents as AnyObject?) as? IOSurface else { finish(name, "a card shows no bitmap at \(zoom)") }
          let want = Int((l.bounds.width * scale).rounded(.up))
          if s.width != want { finish(name, "a card shows \(s.width) px at zoom \(zoom), want \(want)") }
        }
        next()
      }
    }
    check(1.5) { check(1) { finish(name, nil) } }
  }

  /// The dot grid is a few hundred layers at most, as the window server slows its events to half for thousands, and its
  /// dots are in the middles of the world's cells, to a pixel's half, hidden below 40 %.
  private static func gridDots(_ d: Driver) {
    let name = "grid-dots", grid = d.wc.grid
    /// The layers the window server composites, a replicator's copies each counted.
    func copies(_ l: CALayer) -> Int {
      if l.isHidden { return 0 }
      return 1 + (l.sublayers ?? []).reduce(0) { $0 + copies($1) } * ((l as? CAReplicatorLayer)?.instanceCount ?? 1)
    }
    func check(_ zooms: [CGFloat]) {
      guard let zoom = zooms.first else { finish(name, nil) }
      d.wc.place(origin: NSPoint(x: -317.3 / zoom, y: -211.7 / zoom), zoom: zoom)
      d.later(0.3) {
        let n = copies(grid.layer!), shown = d.wc.scrollView.magnification >= 0.4
        if n > 300 { finish(name, "the grid is \(n) layers at \(zoom)") }
        if (n > 10) != shown { finish(name, "the grid is \(n) layers at \(zoom)") }
        if shown {
          let t = CGFloat(Metrics.grid) * d.wc.scrollView.magnification, origin = grid.convert(NSPoint.zero, from: d.canvas)
          let paper = grid.paperFrame, half = 0.5 / d.window.backingScaleFactor + 0.001
          func off(_ v: CGFloat, _ o: CGFloat) -> CGFloat { abs((v - o - t / 2).remainder(dividingBy: t)) }
          for l in grid.rows {
            let x = paper.minX + l.frame.minX + t / 2, y = paper.minY + l.frame.midY
            if off(x, origin.x) > half || off(y, origin.y) > half { finish(name, "a row of dots at \(x), \(y) is off the grid at \(zoom)") }
          }
        }
        check(Array(zooms.dropFirst()))
      }
    }
    check([0.41, 0.5, 1, 1.37, 2, 0.39])
  }

  /// Cards are as tall as their lines: a title, three lines, a title that wraps, a long back.
  private static func cardHeights(_ d: Driver) {
    let name = "card-heights"
    let line = Metrics.grid
    let want = ["one": 2 * line, "three": 4 * line, "wraps": 3 * line]
    for (id, h) in want where d.canvas.height(id) != h { finish(name, "\(id) is \(d.canvas.height(id)) high, want \(h)") }
    guard let notes = d.board.card("notes") else { finish(name, "fixture missing") }
    let back = Double(TextMetrics.backHeight(notes))
    // a heading line and 14 lines of notes, with padding
    if back != 17 * line { finish(name, "the back is \(back) high, want \(17 * line)") }
    finish(name, nil)
  }

  /// A card dragged into a lane floats up to the top of the lane.
  private static func dragIntoLane(_ d: Driver) {
    let name = "drag-into-lane"
    guard let card = d.board.card("a"), let lane = d.board.lane("l") else { finish(name, "fixture missing") }
    let from = NSPoint(x: card.x + card.w / 2, y: card.y + 24)
    d.drag(from: from, to: NSPoint(x: lane.x + lane.w * 0.3, y: lane.y + lane.h * 0.6))
    guard let moved = d.board.card("a") else { finish(name, "card gone") }
    let centre = moved.rect(height: d.canvas.height("a"))
    if moved.y != lane.y + Metrics.stackTop { finish(name, "card at y \(moved.y), want \(lane.y + Metrics.stackTop)") }
    if !lane.rect.takes(centre) { finish(name, "card not in lane: \(moved.x), \(moved.y)") }
    if !d.model.undoManager.canUndo { finish(name, "no undo step") }
    finish(name, nil)
  }
}

extension SelfTest {
  /// The view glides after a lane that moved clear out of sight as it was let go, and no other way; a scroll or a new
  /// press stops it.
  @MainActor fileprivate static func dropFollow(_ d: Driver) {
    let name = "drop-follow", sv = d.wc.scrollView
    skipUnlessVisible(name, d)
    Spring.less = false
    let from = NSPoint(x: -8, y: -80)
    func look() {
      sv.stopSprings()
      sv.magnification = 1
      d.canvas.scroll(from)
      if abs(d.canvas.visibleRect.minX - from.x) > 1 { finish(name, "the view is at \(d.canvas.visibleRect.origin)") }
    }
    /// Lane "l" taken by its header and let go with its left at `x`.
    func drop(at x: Double) {
      guard let l = d.board.lane("l") else { finish(name, "fixture missing") }
      d.drag(from: NSPoint(x: l.x + 24, y: l.y + 24), to: NSPoint(x: x + 24, y: l.y + 24))
    }
    func rest(_ since: Double = CACurrentMediaTime(), then: @escaping () -> Void) {
      d.later(0.1) {
        if !sv.animating { return then() }
        if CACurrentMediaTime() - since > 5 { finish(name, "still gliding after 5 s") }
        rest(since, then: then)
      }
    }
    func back() {
      d.model.undoManager.undo()
      look()
    }
    look()
    // onto "m": it goes left of it, out of sight
    drop(at: 0)
    rest {
      guard let l = d.board.lane("l"), l.x == -312 else { finish(name, "lanes at \(d.board.lanes.map { "\($0.id) \($0.x),\($0.y)" }) view \(d.canvas.visibleRect)") }
      let v = d.canvas.visibleRect
      if !v.contains(d.canvas.doc(l.rect)) { finish(name, "the lane is out of sight: \(l.rect), the view \(v)") }
      shot(d, "followed")
      let there = v.origin
      d.model.undoManager.undo()
      rest {
        if d.canvas.visibleRect.origin != there { finish(name, "an undo moved the view") }
        look()
        // on nothing, half out of sight: it stays, and so does the view
        let out = (d.canvas.visibleRect.maxX - 144).rounded()
        drop(at: out)
        if abs((d.board.lane("l")?.x ?? .infinity) - out) > Metrics.grid { finish(name, "the lane did not stay at \(out)") }
        if sv.animating || d.canvas.visibleRect.origin != from { finish(name, "a lane that stayed moved the view") }
        back()
        // moved clear where it is still in view
        sv.stopSprings()
        d.canvas.scroll(NSPoint(x: -420, y: from.y))
        let wide = d.canvas.visibleRect.origin
        drop(at: 0)
        if d.board.lane("l")?.x != -312 { finish(name, "the lane did not move clear") }
        if sv.animating || d.canvas.visibleRect.origin != wide { finish(name, "a lane still in view moved it") }
        back()
        // a new press stops the glide, and so does a scroll
        for press in [true, false] {
          drop(at: 0)
          if !sv.animating { finish(name, "no glide to stop") }
          if press {
            let p = NSPoint(x: d.canvas.visibleRect.maxX - 40, y: d.canvas.visibleRect.maxY - 40)
            d.mouse(.leftMouseDown, p)
            if sv.animating { finish(name, "gliding on under a press") }
            d.mouse(.leftMouseUp, p)
          } else {
            let e = CGEvent(scrollWheelEvent2Source: nil, units: .pixel, wheelCount: 2, wheel1: 0, wheel2: 0, wheel3: 0)!
            sv.scrollWheel(with: NSEvent(cgEvent: e)!)
            if sv.animating { finish(name, "gliding on under a scroll") }
          }
          back()
        }
        // and a zoom key: the view stays where the key caught it, about its middle
        drop(at: 0)
        let clip = sv.contentView, mid = d.canvas.visibleRect.center
        d.wc.zoomOut(nil)
        rest {
          let now = d.canvas.visibleRect.center
          // a glide going on moves over 100
          if abs(now.x - mid.x) > 20 || abs(now.y - mid.y) > 20 { finish(name, "glided on under a zoom key, from \(mid) to \(now) at \(clip.bounds)") }
          finish(name, nil)
        }
      }
    }
  }

  /// A card let go over others is drawn over them in every frame until it rests, and no longer.
  fileprivate static func dropOnTop(_ d: Driver) {
    let name = "drop-on-top"
    skipUnlessVisible(name, d)
    Spring.less = false
    guard let a = d.board.card("a"), let card = d.canvas.cardLayers["a"], let cards = card.superlayer else { finish(name, "fixture missing") }
    // four times slower, for enough frames on a busy Mac
    cards.speed = 0.25
    let from = NSPoint(x: a.x + a.w / 2, y: a.y + 24), to = NSPoint(x: from.x + 120, y: from.y + 130)
    d.mouse(.leftMouseDown, from)
    for i in 1...10 { d.mouse(.leftMouseDragged, NSPoint(x: from.x + (to.x - from.x) * Double(i) / 10, y: from.y + (to.y - from.y) * Double(i) / 10)) }
    var slid = 0, covered: [String] = []
    let z = { (l: CardLayer) in (l.presentation() ?? l).zPosition }
    func look(since: Double) {
      let ms = Int((CACurrentMediaTime() - since) * 1000), at = (card.presentation() ?? card).frame
      if abs(at.midX - card.position.x) > 1 || abs(at.midY - card.position.y) > 1 {
        slid += 1
        let over = d.canvas.cardLayers.filter { $0.value !== card && z($0.value) > z(card) && ($0.value.presentation() ?? $0.value).frame.intersects(at) }
        if !over.isEmpty { covered.append("\(ms) ms: \(over.keys.sorted().joined(separator: ","))") }
      }
      if card.animationKeys()?.isEmpty == false, ms < 20000 { return d.later(0.016) { look(since: since) } }
      if slid < 5 { finish(name, "the card slid in \(slid) frames") }
      if !covered.isEmpty { finish(name, "cards over it, \(covered.joined(separator: "; "))") }
      if z(card) > 100 { finish(name, "still over the others at rest, at \(z(card))") }
      finish(name, nil)
    }
    // lifted on screen first
    d.later(3) {
      d.mouse(.leftMouseUp, to)
      let since = CACurrentMediaTime()
      // once Core Animation has the drop
      d.later(0.03) { look(since: since) }
    }
  }
}

extension SelfTest {
  /// A new lane, by L or the toolbar, takes what is typed at once as its name, in sight and in one undo step, until
  /// Return, Esc or a click elsewhere. ⌘Z meanwhile takes back its typing, or a rename's, and nothing on the board.
  @MainActor fileprivate static func newLane(_ d: Driver) {
    let name = "new-lane"
    let makes = [("L", { d.key("l", code: 37) }), ("the toolbar", { d.wc.newLane(nil) })]
    // in the middle, which is ground: near an edge the window or a scroller takes the press
    let ends = [("Return", { d.key("\r", code: 36) }), ("Esc", { d.key("\u{1b}", code: 53) }),
                ("a click", { d.click(d.canvas.visibleWorldCentre) })]
    for (how, make) in makes {
      for (end, done) in ends {
        for (typed, want) in [("Lidl 1", "Lidl 1"), ("", "Lane")] {
          let what = "a lane by \(how), \"\(typed)\" typed, then \(end)"
          make()
          guard let field = d.canvas.renaming?.field, field.currentEditor() === d.window.firstResponder else { finish(name, "\(what): its name is not being typed") }
          if !d.canvas.visibleRect.contains(field.convert(field.bounds, to: d.canvas)) { finish(name, "\(what): its name is out of sight") }
          d.type(typed)
          done()
          if d.canvas.renaming != nil || d.window.firstResponder !== d.canvas { finish(name, "\(what): the name is still being typed") }
          if d.board.lanes.map(\.title) != ["Full", want] { finish(name, "\(what): the lanes are \(d.board.lanes.map(\.title))") }
          d.model.undoManager.undo()
          if d.board.lanes.map(\.title) != ["Full"] { finish(name, "\(what): undone, the lanes are \(d.board.lanes.map(\.title))") }
        }
      }
    }
    let key = { (mods: NSEvent.ModifierFlags) in d.key("z", code: 6, mods: mods) }
    func typed() -> String { (d.window.firstResponder as? NSTextView)?.string ?? "no field" }
    var what = ""
    func check(_ step: String, _ text: String, undo: Bool, redo: Bool, board: [String]) {
      if typed() != text { finish(name, "\(what), \(step): “\(typed())” is typed, not “\(text)”") }
      let can = [d.enabled("z", mods: .command), d.enabled("z", mods: [.command, .shift])]
      if can != [undo, redo] { finish(name, "\(what), \(step): Undo and Redo are enabled \(can), want \([undo, redo])") }
      let have = d.board.lanes.map(\.title) + d.board.cards.map(\.text)
      if have != board { finish(name, "\(what), \(step): the board has \(have), want \(board)") }
    }
    d.model.perform("New Card") { $0.cards.append(Card(id: "c", x: 2496, y: 0, text: "Milk")) }
    // a card's edit, which a lane's name does as
    what = "a card's edit"
    d.canvas.beginEdit("c")
    check("nothing typed", "Milk", undo: false, redo: false, board: ["Full", "Milk"])
    key(.command)
    check("⌘Z", "Milk", undo: false, redo: false, board: ["Full", "Milk"])
    if d.canvas.editing == nil { finish(name, "\(what): ⌘Z ended it") }
    d.canvas.endEditing()
    d.window.makeFirstResponder(d.canvas)
    let namings: [(String, () -> Void, String)] = [
      ("a new lane", makes[0].1, "Lane"),
      ("a rename", { d.canvas.beginRename("l") }, "Full"),
    ]
    // an event of the app's ends the undo group each stretch is typed in, as the next key's does
    var steps: [@MainActor () -> Void] = []
    func stretch(_ text: String) {
      steps.append {
        d.type(text)
        (d.window.firstResponder as? NSTextView)?.breakUndoCoalescing()
        NSApp.postEvent(NSEvent.otherEvent(with: .applicationDefined, location: .zero, modifierFlags: [], timestamp: ProcessInfo.processInfo.systemUptime,
          windowNumber: d.window.windowNumber, context: nil, subtype: 0, data1: 0, data2: 0)!, atStart: false)
      }
    }
    func names() -> [String] { d.board.lanes.map(\.title) + d.board.cards.map(\.text) }
    for (how, begin, old) in namings {
      var board: [String] = []
      steps.append {
        what = how
        begin()
        board = names()
        check("nothing typed", old, undo: false, redo: false, board: board)
        key(.command)
        check("⌘Z with nothing typed", old, undo: false, redo: false, board: board)
      }
      stretch("Lidl")
      stretch(" 1")
      steps.append {
        // the other person's card arrives meanwhile
        guard let doc = d.wc.document as? BoardDocument else { finish(name, "no document") }
        let theirs = Card(id: "t-\(old)", x: 2496, y: 240, text: "Theirs")
        Library.shared.spaces.local.store.apply([theirs.id: .fields(Records.card(theirs, board: doc.boardID, order: "z").fields)])
        doc.binding.pull()
        board = names()
        check("typed", "Lidl 1", undo: true, redo: false, board: board)
        key(.command)
        check("⌘Z", "Lidl", undo: true, redo: true, board: board)
        key(.command)
        check("⌘Z twice", old, undo: false, redo: true, board: board)
        key(.command)
        check("⌘Z past the typing", old, undo: false, redo: true, board: board)
        key([.command, .shift])
        check("⇧⌘Z", "Lidl", undo: true, redo: true, board: board)
        key([.command, .shift])
        check("⇧⌘Z twice", "Lidl 1", undo: true, redo: false, board: board)
        d.key("\r", code: 36)
        let named = d.board.lanes.map(\.title)
        if !named.contains("Lidl 1") { finish(name, "\(what), then Return: the lanes are \(named)") }
        key(.command)
        let undone = d.board.lanes.map(\.title)
        // the card's edit ended unchanged, so the step before the naming is the last
        if undone != ["Full"] || d.board.card("c") == nil { finish(name, "\(what), then Return and ⌘Z: the lanes are \(undone)") }
        key([.command, .shift])
        let redone = d.board.lanes.map(\.title)
        if redone.sorted() != named.sorted() { finish(name, "\(what), then Return, ⌘Z and ⇧⌘Z: the lanes are \(redone), not \(named)") }
        // back as before, for the next
        key(.command)
      }
    }
    func next() {
      if steps.isEmpty { finish(name, nil) }
      let step = steps.removeFirst()
      d.later(0.05) { MainActor.assumeIsolated { step(); next() } }
    }
    next()
  }
}

extension SelfTest {
  /// The press that ends an edit takes the card drawn there, though a merge during the edit put another above it, and a
  /// drag keeps it under the pointer.
  @MainActor fileprivate static func pressEndsEdit(_ d: Driver) {
    let name = "press-ends-edit"
    guard let was = d.board.card("b"), let doc = d.wc.document as? BoardDocument else { finish(name, "fixture missing") }
    d.canvas.beginEdit("e")
    d.type("!")
    let new = Card(id: "n", x: 24, y: 48, text: "New")
    Library.shared.spaces.local.store.apply(["n": .fields(Records.card(new, board: doc.boardID, order: "z").fields)])
    doc.binding.pull()
    guard d.canvas.editing != nil, d.board.card("n") != nil, let b = d.board.card("b"), b != was else { finish(name, "the merge did not come in during the edit") }
    let from = NSPoint(x: b.x + b.w / 2, y: b.y + 24)
    d.mouse(.leftMouseDown, from)
    guard d.canvas.editing == nil else { finish(name, "the press did not end the edit") }
    if d.canvas.selection != ["b"] { finish(name, "the press took \(d.canvas.selection.sorted()), not b") }
    d.mouse(.leftMouseDragged, NSPoint(x: from.x + 336, y: from.y + 240))
    d.mouse(.leftMouseUp, NSPoint(x: from.x + 336, y: from.y + 240))
    let at = d.board.card("b").map { [$0.x, $0.y] }
    finish(name, at == [b.x + 336, b.y + 240] ? nil : "b dragged to \(at ?? [])")
  }
}

extension SelfTest {
  /// Click to select, a colour, ⌫ with the stack closing up, a selection box, ⌥-drag of a pile.
  fileprivate static func keysAndPiles(_ d: Driver) {
    let name = "keys-and-piles"
    func centre(_ id: String) -> NSPoint {
      let c = d.board.card(id)!
      return NSPoint(x: c.x + c.w / 2, y: c.y + d.canvas.height(id) / 2)
    }
    d.click(centre("b"))
    if d.canvas.selection != ["b"] { finish(name, "click selected \(d.canvas.selection)") }
    d.canvas.setColor(3)
    if d.board.card("b")?.color != 3 { finish(name, "colouring did nothing") }
    d.key("\u{7f}", code: 51)
    if d.board.card("b") != nil { finish(name, "delete did nothing") }
    if d.board.card("c")?.y != 144 { finish(name, "stack did not close up: c at \(d.board.card("c")!.y)") }
    d.mouse(.leftMouseDown, NSPoint(x: 600, y: 600))
    d.mouse(.leftMouseDragged, NSPoint(x: 300, y: 330))
    let box = d.canvas.marquee
    if box.isHidden || (box.layer?.borderWidth ?? 0) == 0 || box.layer?.backgroundColor == nil { finish(name, "the selection box does not show") }
    d.mouse(.leftMouseUp, NSPoint(x: 300, y: 330))
    d.drag(from: NSPoint(x: 600, y: 600), to: NSPoint(x: 10, y: 60))
    if d.canvas.selection != ["a", "c"] { finish(name, "box selected \(d.canvas.selection)") }
    d.drag(from: centre("a"), to: NSPoint(x: 840, y: 96), mods: .option)
    let xs = ["a", "c"].map { d.board.card($0)!.x }
    if xs != [720, 720] { finish(name, "pile not carried: x \(xs)") }
    d.key("z", code: 6, mods: .command)
    if d.board.card("a")?.x != 24 { finish(name, "undo did not restore the pile") }
    finish(name, nil)
  }
}

extension SelfTest {
  /// Typing on the one card selected opens it with all that is typed at its end, and L makes a lane only with nothing
  /// selected; the Board menu names the keys and takes none of them from what is being written. The keys go to the app, as
  /// a keyboard's do, so that its menus see them first.
  @MainActor fileprivate static func typeOnCard(_ d: Driver) {
    let name = "type-on-card"
    let codes: [Character: UInt16] = ["l": 37, "L": 37, "1": 18, "3": 20, "4": 21, " ": 49, "a": 0, "@": 37, "\u{1b}": 53]
    func check(_ ok: Bool, _ what: @autoclosure () -> String) { if !ok { finish(name, what()) } }
    func keys(_ text: String, _ mods: NSEvent.ModifierFlags = [], chars: String? = nil) {
      for k in text {
        NSApp.sendEvent(NSEvent.keyEvent(with: .keyDown, location: .zero, modifierFlags: mods, timestamp: ProcessInfo.processInfo.systemUptime,
          windowNumber: d.window.windowNumber, context: nil, characters: chars ?? String(k), charactersIgnoringModifiers: String(k), isARepeat: false, keyCode: codes[k] ?? 0)!)
      }
    }
    func centre(_ id: String) -> NSPoint {
      let r = d.canvas.drawnRect(d.board.card(id)!)
      return NSPoint(x: r.x + r.w / 2, y: r.y + r.h / 2)
    }
    func text(_ id: String) -> String { d.board.card(id)?.text ?? "none" }
    func lanes() -> [String] { d.board.lanes.map(\.title) }
    func undo() { d.key("z", code: 6, mods: .command) }
    func item(_ title: String) -> NSMenuItem {
      let menu = NSApp.mainMenu!.item(withTitle: "Board")!.submenu!
      return menu.item(withTitle: title) ?? menu.item(withTitle: "Colour")!.submenu!.item(withTitle: title)!
    }
    func on() -> [String] { ["New Card", "New Lane", "Turn Over", "Pink"].filter { d.wc.validateMenuItem(item($0)) } }
    func choose(_ title: String) { _ = d.wc.perform(item(title).action!, with: item(title)) }

    let named = ["New Lane", "Turn Over", "Yellow", "Pink", "Blue", "Green", "Grey"].map { item($0).keyEquivalent }
    check(named == ["l", " ", "", "", "", "", ""], "the menu names \(named)")
    check(on() == ["New Card", "New Lane"], "with nothing selected the menu has \(on())")

    // l and 1 as well, first and amid the word
    for word in ["Lal 1 la", "al 3"] {
      d.click(centre("a"))
      keys(word)
      check(text("a") == "Milk" + word, "“\(word)” typed on the card made “\(text("a"))”")
      check(on() == ["New Card", "New Lane"], "while a card is written the menu has \(on())")
      keys("\u{1b}")
      check(d.canvas.editing == nil && d.canvas.selection == ["a"], "Esc left \(d.canvas.selection) selected")
      undo()
      check(text("a") == "Milk", "one undo left “\(text("a"))”")
    }
    keys("L", .option, chars: "@")
    check(text("a") == "Milk@", "⌥L, which types @, made “\(text("a"))”")
    keys("\u{1b}")
    undo()
    // a key that waits for the next opens the card and is no step
    keys("a", chars: "")
    check(d.canvas.editing?.id == "a", "a dead key did not open the card")
    keys("\u{1b}")
    check(d.undoes()[0] == "-", "a dead key alone left “\(d.undoes()[0])”")

    // a digit first is written too, and colours nothing
    keys("14:30 Hamburg")
    check(text("a") == "Milk14:30 Hamburg" && d.board.card("a")?.color == 1, "a time typed on the card made “\(text("a"))”, colour \(d.board.card("a")?.color ?? 0)")
    keys("\u{1b}")
    undo()
    choose("Blue")
    check(on() == ["New Card", "New Lane", "Turn Over", "Pink"], "with a card selected the menu has \(on())")
    check(d.wc.validateMenuItem(item("Blue")) && item("Blue").state == .on, "Blue has no mark")
    choose("Pink")
    check(d.board.card("a")?.color == 2, "Pink made the colour \(d.board.card("a")!.color)")
    keys(" ")
    check(d.canvas.turned == "a", "Space did not turn the card")
    keys("a l")
    check(d.board.card("a")?.notes == "Backa l" && text("a") == "Milk", "typed on a turned card: \(text("a")) / \(d.board.card("a")?.notes ?? "nil")")
    keys("\u{1b}")
    choose("Turn Over")
    check(d.canvas.turned == nil, "Turn Over did not turn it back")

    // someone else writes in it: nothing typed goes anywhere
    d.canvas.presence.taken = ["a": Person(device: "AA", name: "Ida")]
    keys("Lal 3")
    check(d.canvas.editing == nil && text("a") == "Milk" && d.board.card("a")?.color == 2 && lanes() == ["Doing"], "typed on a card another has: “\(text("a"))”, colour \(d.board.card("a")?.color ?? 0), lanes \(lanes()), edited \(d.canvas.editing?.id ?? "none")")
    d.canvas.presence = CanvasPresence()
    // the middle is ground in any window; a point further out missed the smaller one of CI's screen
    d.click(d.canvas.visibleWorldCentre)
    check(d.canvas.core.refused == nil, "a click on the ground did not end the refusal")

    for selection in [["a", "b"], ["l"], ["a", "l"]] as [Set<String>] {
      d.canvas.selection = selection
      keys("lL")
      check(lanes() == ["Doing"] && d.canvas.editing == nil && d.canvas.renaming == nil, "l with \(selection) selected: \(lanes())")
    }
    d.canvas.selection = ["a", "l"]
    check(on() == ["New Card", "New Lane", "Pink"], "with a card and a lane selected the menu has \(on())")
    // nothing has the keyboard, as after another took a card from under its writer
    d.canvas.selection = ["a"]
    d.window.makeFirstResponder(nil)
    let was = d.board
    keys("l 1")
    // nor does the bar take them when asked, which AppKit does only in an app in front
    for k in ["l", " "] {
      check(!NSApp.mainMenu!.performKeyEquivalent(with: NSEvent.keyEvent(with: .keyDown, location: .zero, modifierFlags: [], timestamp: 0,
        windowNumber: d.window.windowNumber, context: nil, characters: k, charactersIgnoringModifiers: k, isARepeat: false, keyCode: codes[Character(k)]!)!),
        "the menu bar takes “\(k)”")
    }
    check(d.board == was && d.canvas.turned == nil, "the menu took keys: lanes \(lanes()), colour \(d.board.card("a")!.color), turned \(d.canvas.turned ?? "none")")
    d.window.makeFirstResponder(d.canvas)
    d.canvas.selection = []
    // the second l is typed in the new lane's name
    keys("ll 1")
    check(d.canvas.renaming?.field.currentEditor()?.string == "l 1", "the new lane is named “\(d.canvas.renaming?.field.currentEditor()?.string ?? "nothing")”")
    keys("\u{1b}")
    check(lanes() == ["Doing", "l 1"], "the lanes are \(lanes())")
    undo()

    let had = Set(d.board.cards.map(\.id))
    choose("New Card")
    keys("l 1")
    guard let made = d.board.cards.first(where: { !had.contains($0.id) }) else { finish(name, "New Card made none") }
    check(made.text == "l 1", "the new card reads “\(made.text)”")
    let r = d.canvas.drawnRect(made)
    check(!d.board.cards.contains { $0.id != made.id && d.canvas.drawnRect($0).intersects(r) }, "the new card covers another")
    keys("\u{1b}")
    d.canvas.selection = []

    d.key("f", code: 3, mods: .command)
    d.later(0.5) {
      MainActor.assumeIsolated {
        guard let field = d.window.firstResponder as? NSTextView else { finish(name, "⌘F did not focus a find field") }
        field.selectAll(nil)
        keys("l 1")
        check(field.string == "l 1" && lanes() == ["Doing"], "typed in Find: “\(field.string)”, lanes \(lanes())")
        finish(name, nil)
      }
    }
  }
}

extension SelfTest {
  /// The board without the mouse: Tab to it and back, arrows from card to card into sight, Return to write, ⇧⌘N, also below the one selected, and a
  /// card moved by the menu's keys, which are the text's own while one writes.
  @MainActor fileprivate static func boardKeys(_ d: Driver) {
    let name = "board-keys", list = d.wc.list.outline
    func check(_ ok: Bool, _ what: @autoclosure () -> String) { if !ok { finish(name, what()) } }
    func keys(_ codes: UInt16..., mods: NSEvent.ModifierFlags = []) {
      let chars: [UInt16: String] = [48: "\t", 36: "\r", 53: "\u{1b}", 123: "\u{F702}", 124: "\u{F703}", 125: "\u{F701}", 126: "\u{F700}"]
      // as a keyboard's, whose arrows have these two
      for c in codes { d.key(mods == .shift && c == 48 ? "\u{19}" : chars[c]!, code: c, mods: (123...126).contains(c) ? mods.union([.function, .numericPad]) : mods) }
    }
    let tab: UInt16 = 48, enter: UInt16 = 36, esc: UInt16 = 53, left: UInt16 = 123, right: UInt16 = 124, down: UInt16 = 125, up: UInt16 = 126
    func selected(_ want: Set<String>, _ what: String) { check(d.canvas.selection == want, "\(what): \(d.canvas.selection.sorted()) selected, not \(want.sorted())") }
    func text(_ id: String) -> String { d.board.card(id)?.text ?? "none" }
    func lane(_ x: Double) -> [String] { d.board.cards.filter { $0.x == x }.sorted { $0.y < $1.y }.map(\.id) }
    func menu(_ title: String) -> NSMenuItem {
      let board = NSApp.mainMenu!.item(withTitle: "Board")!.submenu!
      return board.item(withTitle: title) ?? board.item(withTitle: "Move Card")!.submenu!.item(withTitle: title)!
    }
    func on() -> [String] { ["Edit Card", "Up", "Down", "Left", "Right"].filter { d.wc.validateMenuItem(menuItems[$0]!) } }
    let menuItems = Dictionary(uniqueKeysWithValues: ["Edit Card", "Up", "Down", "Left", "Right"].map { ($0, menu($0)) })
    func move(_ key: Int) { d.key(String(UnicodeScalar(key)!), code: 0, mods: [.command, .control]) }

    /// Home and End, as the list has them: to where what is on the board starts and ends, the selection staying.
    func ends() {
      let rects = d.board.cards.map(d.canvas.drawnRect) + d.board.lanes.map(\.rect)
      let first = NSPoint(x: rects.map(\.x).min()!, y: rects.map(\.y).min()!)
      let last = NSPoint(x: rects.map { $0.x + $0.w }.max()!, y: rects.map { $0.y + $0.h }.max()!)
      let kept = d.canvas.selection
      func press(_ code: UInt16, _ mods: NSEvent.ModifierFlags = []) {
        d.key(code == 115 ? "\u{F729}" : "\u{F72B}", code: code, mods: mods.union(.function))
      }
      func seen(_ p: NSPoint) -> Bool { d.canvas.visibleRect.insetBy(dx: -1, dy: -1).contains(p) }
      press(115)
      d.later(1) { MainActor.assumeIsolated {
        let v = d.canvas.visibleRect
        check(abs(first.x - v.minX - 16) < 2 && abs(first.y - v.minY - 16) < 2, "Home showed \(v), the first is at \(first)")
        press(119)
        d.later(1) { MainActor.assumeIsolated {
          let v = d.canvas.visibleRect
          check(abs(v.maxX - last.x - 16) < 2 && abs(v.maxY - last.y - 16) < 2, "End showed \(v), the last is at \(last)")
          check(d.canvas.selection == kept, "Home and End left \(d.canvas.selection) selected")
          press(115, .shift)
          d.later(1) { MainActor.assumeIsolated {
            check(d.canvas.visibleRect == v, "⇧Home moved the board")
            d.canvas.selection = ["a"]
            keys(enter)
            press(115)
            d.later(1) { MainActor.assumeIsolated {
              check(d.canvas.editing?.id == "a" && !seen(first), "Home while a card is written showed \(d.canvas.visibleRect)")
              keys(esc)
              // below the card selected, and below that again where one left blank stood
              for (blank, text) in [(false, "One"), (true, "Two")] {
                d.canvas.selection = ["a"]
                if blank { d.key("n", code: 45, mods: [.command, .shift]) }
                d.key("n", code: 45, mods: [.command, .shift])
                d.type(text)
                keys(esc)
              }
              let below = lane(24).dropFirst().map(text)
              check(below == ["Two", "One"], "⇧⌘N below a card made the lane \(below)")
              // while the other lane is named, then below that card
              d.canvas.selection = ["m"]
              keys(enter)
              d.type("Shop")
              for text in ["Three", "Four"] {
                d.key("n", code: 45, mods: [.command, .shift])
                d.type(text)
              }
              keys(esc)
              let named = d.board.lane("m")?.title, end = lane(336).suffix(2).map(text)
              check(named == "Shop" && end == ["Three", "Four"], "⇧⌘N while a lane is named made “\(named ?? "none")” \(end)")
              finish(name, nil)
            } }
          } }
        } }
      } }
    }

    d.wc.place(origin: NSPoint(x: -20, y: -20), zoom: 1)
    d.wc.listShown = true
    d.later(0.6) { MainActor.assumeIsolated {
      d.window.makeFirstResponder(list)
      check(d.canvas.selection.isEmpty && on().isEmpty, "with nothing selected the menu has \(on())")
      // with Keyboard navigation on, by way of the two buttons
      for _ in 0..<3 where d.window.firstResponder !== d.canvas { keys(tab) }
      check(d.window.firstResponder === d.canvas, "Tab from the list went to \(String(describing: d.window.firstResponder))")
      selected(["a"], "Tab from the list")
      for _ in 0..<3 where !(d.window.firstResponder === list) { keys(tab) }
      check(d.window.firstResponder === list, "Tab from the board went to \(String(describing: d.window.firstResponder))")
      for _ in 0..<3 where d.window.firstResponder !== d.canvas { keys(tab, mods: .shift) }
      check(d.window.firstResponder === d.canvas, "⇧Tab from the list went to \(String(describing: d.window.firstResponder))")

      keys(down)
      selected(["b"], "↓")
      check(on() == ["Edit Card", "Up", "Right"], "on the lane’s last card the menu has \(on())")
      keys(up, mods: .shift)
      selected(["a", "b"], "⇧↑")
      check(on().isEmpty, "with two selected the menu has \(on())")
      keys(down)
      keys(right)
      selected(["m"], "→ to an empty lane")
      _ = d.wc.validateMenuItem(menuItems["Edit Card"]!)
      check(menuItems["Edit Card"]!.title == "Rename Lane", "with a lane selected the menu has \(menuItems["Edit Card"]!.title)")
      keys(enter)
      check(d.canvas.renaming?.id == "m", "Return did not rename the lane")
      keys(esc)
      keys(left, down)
      selected(["b"], "← and ↓")

      // writing keeps its Return and arrows
      keys(enter)
      check(d.canvas.editing?.id == "b" && text("b") == "Bread", "Return opened \(d.canvas.editing?.id ?? "nothing"), “\(text("b"))”")
      check(on().isEmpty, "while a card is written the menu has \(on())")
      d.type("!")
      keys(enter)
      d.type("Rye")
      keys(left, left, up)
      check(d.canvas.editing?.id == "b" && d.canvas.selection == ["b"], "an arrow left the card being written")
      move(NSUpArrowFunctionKey)
      keys(esc)
      check(text("b") == "Bread!\nRye" && lane(24) == ["a", "b"], "written “\(text("b"))”, the lane is \(lane(24))")
      check(d.window.firstResponder === d.canvas, "Esc left the board without the keyboard")

      move(NSUpArrowFunctionKey)
      check(lane(24) == ["b", "a"], "⌃⌘↑ made the lane \(lane(24))")
      move(NSRightArrowFunctionKey)
      check(lane(24) == ["a"] && lane(336) == ["b"], "⌃⌘→ made the lanes \(lane(24)) and \(lane(336))")
      selected(["b"], "a move")
      check(d.undoes()[0] == "Undo Move", "a move is undone by “\(d.undoes()[0])”")

      // another has the next one
      d.canvas.presence.taken = ["a": Person(device: "AA", name: "Ida")]
      keys(left)
      selected(["l"], "← to a lane whose card another has")
      keys(right, right)
      d.canvas.presence = CanvasPresence()
      selected(["far"], "→ past the lanes")
      let had = Set(d.board.cards.map(\.id))
      d.later(1) { MainActor.assumeIsolated {
        check(d.canvas.visibleRect.contains(d.canvas.doc(d.canvas.drawnRect(d.board.card("far")!))), "the card reached is out of sight")
        d.key("n", code: 45, mods: [.command, .shift])
        d.type("New")
        keys(esc)
        guard let made = d.board.cards.first(where: { !had.contains($0.id) }) else { finish(name, "⇧⌘N made no card") }
        check(made.text == "New", "the new card reads “\(made.text)”")
        selected([made.id], "⇧⌘N")
        ends()
      } }
    } }
  }
}

extension SelfTest {
  /// A card cut and another board chosen in the list, ⌘V pastes it there, the keyboard then on the board; ⌘C and ⌘X are
  /// off in the list, and ⌘V in a name being typed there is the name's.
  @MainActor fileprivate static func pasteFromList(_ d: Driver) {
    let name = "paste-from-list", list = d.wc.list, store = Library.shared.spaces.local.store
    func check(_ ok: Bool, _ what: @autoclosure () -> String) { if !ok { finish(name, what()) } }
    CanvasView.clipboard = .withUniqueName()
    d.wc.listShown = true
    d.window.makeFirstResponder(list.outline)
    check(!d.enabled("v", mods: .command), "Paste is on with nothing to paste")
    d.window.makeFirstResponder(d.canvas)
    d.canvas.selection = ["a"]
    d.key("x", code: 7, mods: .command)
    check(d.board.cards.isEmpty, "⌘X left \(d.board.cards.map(\.text))")
    Library.shared.open(store.createBoard(title: "Other"), in: d.wc)
    d.window.makeFirstResponder(list.outline)
    check(!d.enabled("c", mods: .command) && !d.enabled("x", mods: .command), "Copy or Cut is on in the list")
    check(d.enabled("v", mods: .command), "Paste is off in the list")
    d.key("v", code: 9, mods: .command)
    check(d.wc.window?.title == "Other" && d.board.cards.map(\.text) == ["Mine"], "⌘V in the list left “\(d.window.title)” with \(d.board.cards.map(\.text))")
    check(d.window.firstResponder === d.canvas, "⌘V in the list left the keyboard with \(String(describing: d.window.firstResponder))")
    list.rename(d.wc.boardID!)
    let taker = sequence(first: d.window.firstResponder, next: { $0?.nextResponder }).first { $0?.responds(to: #selector(NSText.paste(_:))) == true }
    check((taker as? NSTextView)?.isFieldEditor == true, "⌘V in a board’s name goes to \(String(describing: taker))")
    CanvasView.clipboard.releaseGlobally()
    finish(name, nil)
  }
}

extension SelfTest {
  /// ⌘V after a cut goes by the last click, and the board menu's Paste by where the menu was opened.
  @MainActor fileprivate static func cutGoes(_ d: Driver) {
    let name = "cut-goes"
    CanvasView.clipboard = .withUniqueName()
    func cut() {
      d.canvas.selection = ["a"]
      d.key("x", code: 7, mods: .command)
      if d.board.cards.map(\.id) != ["p"] { finish(name, "⌘X left \(d.board.cards)") }
    }
    /// Where the card pasted is, taken back again.
    func pasted(_ paste: () -> Void) -> [Double] {
      paste()
      guard let c = d.board.cards.first(where: { $0.id != "p" }) else { finish(name, "nothing pasted") }
      d.key("z", code: 6, mods: .command)
      return [c.x, c.y]
    }
    func check(_ what: String, _ at: [Double], _ want: [Double]) { if at != want { finish(name, "\(what): at \(at), not \(want)") } }
    let v = { d.key("v", code: 9, mods: .command) }, ground = NSPoint(x: 912, y: 408)
    cut()
    check("no click", pasted(v), [24, 72])
    d.click(NSPoint(x: 500, y: 500))
    check("a click on the lane’s blank", pasted(v), [432, 144])
    check("the menu’s Paste after it", pasted {
      let m = d.canvas.menu(for: d.event(.rightMouseDown, ground))!, paste = m.item(withTitle: "Paste")!
      _ = paste.target?.perform(paste.action, with: paste)
    }, [792, 384])
    CanvasView.clipboard.releaseGlobally()
    finish(name, nil)
  }
}

extension SelfTest {
  /// File has the list's commands for the board shown, and Edit's Delete is off with nothing to delete.
  @MainActor fileprivate static func boardMenus(_ d: Driver) {
    let name = "board-menus", mine = d.wc.boardID!, list = d.wc.list
    func check(_ ok: Bool, _ what: @autoclosure () -> String) { if !ok { finish(name, what()) } }
    let file = NSApp.mainMenu!.item(withTitle: "File")!.submenu!
    let delete = NSApp.mainMenu!.item(withTitle: "Edit")!.submenu!.item(withTitle: "Delete")!
    func choose(_ title: String) { _ = d.window.firstResponder?.tryToPerform(file.item(withTitle: title)!.action!, with: file.item(withTitle: title)!) }
    /// What Move Board to offers; nil when it is off.
    func groups() -> [String]? {
      file.delegate!.menuNeedsUpdate!(file)
      // as it opens, AppKit switches off what has neither an action nor a submenu
      file.update()
      let item = file.item(withTitle: "Move Board to")!
      return item.isEnabled ? item.submenu?.items.map(\.title) : nil
    }
    check(!d.canvas.validateMenuItem(delete), "Delete is on with nothing selected")
    d.canvas.selection = ["a"]
    check(d.canvas.validateMenuItem(delete), "Delete is off with a card selected")
    check(groups() == nil, "with no space the board can go to \(groups() ?? [])")
    let space = Library.shared.spaces.join(Invite(server: "http://localhost:9/sync.php", space: newID(), secret: newID(), name: "Home"))
    NotificationCenter.default.post(name: .boardsChanged, object: nil)
    check(groups() == ["Home"], "the board can go to \(groups() ?? [])")

    choose("Rename Board")
    d.later(0.5) { MainActor.assumeIsolated {
      check(d.wc.listShown && (d.window.firstResponder as? NSTextView)?.isFieldEditor == true, "Rename Board left the keyboard with \(String(describing: d.window.firstResponder))")
      (d.window.firstResponder as? NSTextView)?.selectAll(nil)
      d.type("Renamed")
      d.window.makeFirstResponder(list.outline)
      check(Library.shared.spaces.local.store.title(of: mine) == "Renamed", "the board is named “\(Library.shared.spaces.local.store.title(of: mine) ?? "")”")
      check(list.validateMenuItem(delete), "Delete is off with a board marked")
      list.select(space)
      check(!list.validateMenuItem(delete), "Delete is on with a space’s name marked")
      choose("Open Board in New Window")
      let shown = Library.shared.windows.filter { $0.boardID == mine }
      check(shown.count == 2, "the board shows in \(shown.count) windows")
      // the last one goes on without a board
      for id in Library.shared.spaces.local.store.boards.map(\.id) { Library.shared.delete(id, in: Library.shared.spaces.local, from: d.wc) }
      d.later(0.5) { MainActor.assumeIsolated {
        guard let wc = Library.shared.windows.first(where: { $0.boardID == nil }) else { finish(name, "no window without a board") }
        check(!["Open Board in New Window", "Rename Board"].contains { wc.validateMenuItem(file.item(withTitle: $0)!) }, "File’s commands are on with no board")
        wc.list.select(space)
        check(!wc.list.validateMenuItem(delete), "Delete is on with no board")
        finish(name, nil)
      } }
    } }
  }
}

extension SelfTest {
  /// The menus of a card, a lane and the board: about what is clicked, ringed while the menu is open, or about all that is
  /// selected if that is clicked; the selection stays. And ⌘-click adds to it.
  @MainActor fileprivate static func contextMenu(_ d: Driver) {
    let name = "context-menu", accent = Theme.cg(Theme.accent, in: d.canvas.effectiveAppearance), grey = Theme.cg(Theme.ringIdle, in: d.canvas.effectiveAppearance)
    func check(_ ok: Bool, _ what: @autoclosure () -> String) { if !ok { finish(name, what()) } }
    func at(_ id: String) -> NSPoint {
      if let c = d.board.card(id) { let r = d.canvas.drawnRect(c); return NSPoint(x: r.x + 20, y: r.y + 20) }
      let l = d.board.lane(id)!
      return NSPoint(x: l.x + 20, y: l.y + l.h - 40)
    }
    func open(_ p: NSPoint) -> NSMenu {
      guard let m = d.canvas.menu(for: d.event(.rightMouseDown, p)) else { finish(name, "no menu at \(p)") }
      return m
    }
    func on(_ m: NSMenu) -> [String] { m.items.filter { !$0.isSeparatorItem && $0.isEnabled }.map(\.title) }
    func choose(_ m: NSMenu, _ title: String) { m.performActionForItem(at: m.indexOfItem(withTitle: title)) }
    func ring(_ id: String) -> CGColor? {
      if let v = d.canvas.laneViews[id] { v.updateLayer(); return v.layer!.borderWidth == 2 ? v.layer!.borderColor : nil }
      return d.canvas.cardLayers[id]?.sublayers?.first { $0.borderWidth > 0 }?.borderColor
    }
    func text(_ id: String) -> String { d.board.card(id)?.text ?? "none" }
    d.wc.place(origin: NSPoint(x: -20, y: -20), zoom: 1)
    d.canvas.layoutCards()

    d.canvas.selection = ["a"]
    var m = open(at("b"))
    check(on(m) == ["Edit", "Turn Over", "Colour", "Copy", "Delete"], "a card’s menu has \(on(m))")
    check(m.item(withTitle: "Colour")!.submenu!.items.filter { $0.state == .on }.map(\.title) == ["Pink"], "Colour marks another than the card’s")
    d.canvas.menuWillOpen(m)
    check(ring("b") == accent && ring("a") == grey && ring("l") == nil, "while its menu is open the card isn’t the one ringed")
    check(d.canvas.selection == ["a"], "the menu selected \(d.canvas.selection)")
    d.canvas.menuDidClose(m)
    check(ring("b") == nil && ring("a") != nil, "the ring stayed after the menu")
    choose(m.item(withTitle: "Colour")!.submenu!, "Green")
    check(d.board.cards.map(\.color) == [1, 4], "Green made the colours \(d.board.cards.map(\.color))")
    choose(m, "Turn Over")
    check(d.canvas.turned == "b" && d.canvas.selection == ["a"], "Turn Over turned \(d.canvas.turned ?? "none")")
    choose(open(at("b")), "Turn Over")
    choose(m, "Delete")
    check(d.board.cards.map(\.id) == ["a"] && d.canvas.selection == ["a"], "Delete left \(d.board.cards.map(\.id)), \(d.canvas.selection) selected")
    d.key("z", code: 6, mods: .command)

    // ⌘ and ⇧ alike
    for mods in [NSEvent.ModifierFlags.command, .shift] {
      d.canvas.selection = []
      d.click(at("a"))
      d.click(at("b"), mods: mods)
      check(d.canvas.selection == ["a", "b"], "a click with \(mods == .command ? "⌘" : "⇧") left \(d.canvas.selection)")
      d.click(at("a"), mods: mods)
      check(d.canvas.selection == ["b"], "a second one left \(d.canvas.selection)")
      d.click(at("a"), mods: mods)
    }
    m = open(at("a"))
    check(on(m) == ["Colour", "Copy", "Delete"], "the menu of two selected cards has \(on(m))")
    choose(m.item(withTitle: "Colour")!.submenu!, "Grey")
    check(d.board.cards.map(\.color) == [5, 5], "Grey made the colours \(d.board.cards.map(\.color))")

    d.canvas.presence.taken = ["b": Person(device: "AA", name: "Ida")]
    check(on(open(at("b"))) == ["Copy"], "the menu of a card another has: \(on(open(at("b"))))")
    d.canvas.presence = CanvasPresence()

    d.canvas.selection = ["a"]
    m = open(at("l"))
    check(on(m) == ["New Card", "Rename", "Delete"], "a lane’s menu has \(on(m))")
    d.canvas.menuWillOpen(m)
    check(ring("l") == accent && ring("a") == grey, "while its menu is open the lane isn’t the one ringed")
    d.canvas.menuDidClose(m)
    choose(m, "New Card")
    d.type("In the lane")
    check(d.board.cards.last.map { $0.x == 24 && $0.text == "In the lane" } == true, "the lane’s New Card made \(d.board.cards.last!)")
    // a menu ends what is written
    m = open(at("l"))
    check(d.canvas.editing == nil && d.window.firstResponder === d.canvas, "a menu left the card open")
    choose(m, "Rename")
    check(d.canvas.renaming?.id == "l", "Rename did not open the lane’s name")
    d.key("\u{1b}", code: 53)

    let ground = NSPoint(x: 700, y: 320), had = d.board.cards.count
    m = open(ground)
    check(on(m).filter { $0 != "Paste" } == ["New Card", "New Lane"], "the board’s menu has \(on(m))")
    choose(m, "New Card")
    d.type("Here")
    d.key("\u{1b}", code: 53)
    check(d.board.cards.count == had + 1 && d.canvas.drawnRect(d.board.cards.last!).contains(ground.x, ground.y), "New Card made one at \(d.canvas.drawnRect(d.board.cards.last!))")
    choose(open(NSPoint(x: 700, y: 600)), "New Lane")
    d.type("Later")
    d.key("\u{1b}", code: 53)
    check(d.board.lanes.map(\.title) == ["Doing", "Later"], "the lanes are \(d.board.lanes.map(\.title))")

    d.doubleClick(at("a"))
    check(d.canvas.editing != nil, "no edit to look in")
    d.mouse(.leftMouseDown, at("b"))
    check(d.canvas.menu(for: d.event(.rightMouseDown, at("b"))) == nil, "a menu during a press")
    d.mouse(.leftMouseUp, at("b"))
    finish(name, nil)
  }
}

extension SelfTest {
  /// Double-click makes a card ready to type; Esc finishes; ⌘Z removes it in one step.
  fileprivate static func createTypeUndo(_ d: Driver) {
    let name = "create-type-undo"
    d.doubleClick(d.canvas.visibleWorldCentre)
    guard d.window.firstResponder is EditorTextView else { finish(name, "no editor after double-click") }
    d.type("Hello")
    d.key("\u{1b}", code: 53)
    if d.canvas.editing != nil { finish(name, "Esc did not finish editing") }
    if d.board.cards.map(\.text) != ["Hello"] { finish(name, "cards \(d.board.cards.map(\.text))") }
    d.key("z", code: 6, mods: .command)
    if !d.board.cards.isEmpty { finish(name, "undo left \(d.board.cards.count) cards") }
    finish(name, nil)
  }

  /// Closing while a card is being edited keeps its text in the store's file.
  fileprivate static func closeWhileEditing(_ d: Driver) {
    let name = "close-while-editing"
    let file = StoreFile(url: DebugLaunch.storeDirectory.appendingPathComponent("Spaces/local.json"))
    d.doubleClick(d.canvas.visibleWorldCentre)
    d.type("Kept")
    d.window.performClose(nil)
    var tries = 0
    func poll() {
      let texts = ((try? file.load()) ?? nil)?.records.values.compactMap { $0.current.deleted ? nil : $0.current["text"]?.string } ?? []
      if texts.contains("Kept") { finish(name, nil) }
      tries += 1
      if tries > 25 { finish(name, "the store has no Kept: \(texts)") }
      d.later(0.2, poll)
    }
    d.later(0.2, poll)
  }
}

extension SelfTest {
  /// Closing right after creating a card leaves no blank card in the store.
  fileprivate static func closeBlankCard(_ d: Driver) {
    let name = "close-blank-card"
    let file = StoreFile(url: DebugLaunch.storeDirectory.appendingPathComponent("Spaces/local.json"))
    d.doubleClick(d.canvas.visibleWorldCentre)
    d.type(" ")
    d.window.performClose(nil)
    d.later(1.5) {
      guard let state = (try? file.load()) ?? nil else { finish(name, "no store file") }
      let cards = state.records.values.filter { $0.current.kind == "card" && !$0.current.deleted }
      finish(name, cards.isEmpty ? nil : "the store has \(cards.count) cards")
    }
  }
}

extension SelfTest {
  /// Space turns the selected card over and back; a double-click on its corner turns it too; a
  /// double-click edits the back, Tab goes on editing the front, and the session undoes in one step.
  fileprivate static func turnAndTab(_ d: Driver) {
    let name = "turn-and-tab"
    d.click(NSPoint(x: 120, y: 24))
    d.key(" ", code: 49)
    if d.canvas.turned != "a" { finish(name, "Space did not turn the selected card") }
    let back = d.canvas.drawnRect(d.board.card("a")!)
    if back.w != Metrics.backWidth || back.h < Metrics.backMinHeight { finish(name, "back drawn at \(back)") }
    d.key(" ", code: 49)
    if d.canvas.turned != nil { finish(name, "Space did not turn it back") }
    d.doubleClick(NSPoint(x: 236, y: 44))
    if d.canvas.turned != "a" { finish(name, "a double-click on the corner did not turn the card") }
    d.doubleClick(NSPoint(x: 120, y: 100))
    guard let e = d.canvas.editing, e.back else { finish(name, "double-click did not edit the back") }
    d.type(" more")
    d.key("\t", code: 48)
    guard let f = d.canvas.editing, !f.back, d.canvas.turned == nil else { finish(name, "Tab did not switch to the front") }
    d.type("!")
    d.key("\u{1b}", code: 53)
    let c = d.board.card("a")!
    if c.notes != "Back more" || c.text != "Front!" { finish(name, "card is \(c.text) / \(c.notes ?? "nil")") }
    d.key("z", code: 6, mods: .command)
    let u = d.board.card("a")!
    if u.notes != "Back" || u.text != "Front" { finish(name, "undo left \(u.text) / \(u.notes ?? "nil")") }
    finish(name, nil)
  }
}

extension SelfTest {
  /// ⌘0, ⌘+ and ⌘− hold the selected card's middle still on the screen, all through the zoom and pressed again amid it;
  /// one at the window's edge ends wholly in view, Find open or not; with none selected the window's middle holds (#648).
  /// What scrolls the view amid the zoom is not undone.
  @MainActor fileprivate static func zoomKeys(_ d: Driver) {
    let name = "zoom-keys", sv = d.wc.scrollView
    let card = d.canvas.frontRect(d.board.card("a")!)
    func rect() -> NSRect { d.canvas.convert(d.canvas.doc(card), to: nil) }
    func still(_ what: String, _ keys: [(key: String, code: UInt16)], to zoom: CGFloat, of point: @escaping @MainActor () -> NSPoint, then: @escaping @MainActor () -> Void) {
      let was = point()
      for (i, k) in keys.enumerated() { d.later(Double(i) * 0.1) { MainActor.assumeIsolated { d.key(k.key, code: k.code, mods: .command) } } }
      var off = 0.0, zooms: Set<CGFloat> = []
      let watch = Timer(timeInterval: 0.008, repeats: true) { _ in
        MainActor.assumeIsolated {
          off = max(off, hypot(point().x - was.x, point().y - was.y))
          zooms.insert(sv.magnification)
        }
      }
      RunLoop.main.add(watch, forMode: .common)
      d.later(1.5) {
        MainActor.assumeIsolated {
          watch.invalidate()
          if abs(sv.magnification - zoom) > 0.001 { finish(name, "\(what): the zoom is \(sv.magnification), not \(zoom)") }
          if zooms.count < 5, !Spring.reduced { finish(name, "\(what): no zoom was watched") }
          // AppKit puts the scroll position on whole pixels
          if off > 1.5 { finish(name, "\(what): moved \(off) pt on the screen, from \(was) to \(point())") }
          then()
        }
      }
    }
    func whole(_ what: String, then: @escaping @MainActor () -> Void) {
      d.wc.place(origin: NSPoint(x: -20, y: -20), zoom: 0.5)
      d.key("0", code: 29, mods: .command)
      d.later(1.5) {
        MainActor.assumeIsolated {
          let clip = sv.contentView, i = clip.contentInsets, v = clip.convert(clip.bounds, to: nil), r = rect()
          if abs(sv.magnification - 1) > 0.001 { finish(name, "\(what): the zoom is \(sv.magnification)") }
          if abs(r.minX - v.minX - i.left) > 1 || abs(v.maxY - i.top - r.maxY) > 1 { finish(name, "\(what): the card is at \(r) in \(v)") }
          then()
        }
      }
    }
    /// A card the zoom leaves half out, double-clicked before the zoom is done, comes into view and stays there.
    func editedAmid(then: @escaping @MainActor () -> Void) {
      let asked = Spring.less
      Spring.less = false
      let b = d.canvas.doc(d.canvas.frontRect(d.board.card("b")!)), size = d.canvas.showing.size
      d.wc.place(origin: NSPoint(x: b.midX - size.width / 2 - size.width / 0.4 / 2, y: b.midY - size.height / 0.4 / 2), zoom: 0.4)
      d.key("0", code: 29, mods: .command)
      d.later(0.6) {
        MainActor.assumeIsolated {
          let v = d.canvas.showing
          if v.contains(b) || !v.intersects(b) || !sv.animating { finish(name, "amid ⌘0: the card at \(b) is not half out of \(v), or the zoom is done") }
          d.doubleClick(NSPoint(x: b.minX + 20, y: b.midY))
          d.later(1.5) {
            MainActor.assumeIsolated {
              if d.canvas.editingID != "b" { finish(name, "amid ⌘0: a double-click edited \(d.canvas.editingID ?? "nothing")") }
              if abs(sv.magnification - 1) > 0.001 { finish(name, "amid ⌘0: the zoom is \(sv.magnification)") }
              if !d.canvas.showing.contains(b) { finish(name, "edited amid ⌘0, the card at \(b) is partly out of \(d.canvas.showing)") }
              d.canvas.endEditing()
              d.canvas.selection = []
              Spring.less = asked
              then()
            }
          }
        }
      }
    }
    d.wc.place(origin: NSPoint(x: -1400, y: -900), zoom: 0.4)
    d.click(NSPoint(x: 30, y: 20))
    let middle = { @MainActor in NSPoint(x: rect().midX, y: rect().midY) }
    d.later(0.5) {
      MainActor.assumeIsolated {
        if d.canvas.selection != ["a"] { finish(name, "a click selected \(d.canvas.selection)") }
        still("⌘0", [("0", 29)], to: 1, of: middle) {
          still("⌘−", [("-", 27)], to: 0.8, of: middle) {
            // nothing is amid a zoom with less motion, which CI's Macs ask for
            let asked = Spring.less
            Spring.less = false
            still("⌘+, then ⌘0 amid it", [("+", 24), ("0", 29)], to: 1, of: middle) {
              Spring.less = asked
              whole("at the edge") {
                d.canvas.selection = []
                d.wc.place(origin: NSPoint(x: -700, y: -500), zoom: 0.5)
                let mid = NSPoint(x: d.canvas.showing.midX, y: d.canvas.showing.midY)
                still("⌘0, none selected", [("0", 29)], to: 1, of: { d.canvas.convert(mid, to: nil) }) {
                  editedAmid {
                    d.key("f", code: 3, mods: .command)
                    d.later(0.6) {
                      MainActor.assumeIsolated {
                        d.canvas.selection = ["a"]
                        whole("at the edge with Find open") { finish(name, nil) }
                      }
                    }
                  }
                }
              }
            }
          }
        }
      }
    }
  }

  /// ⇧0 returns to 100 %; scrolling never edits the document; position and zoom survive window
  /// restoration, but not out of sight of every card.
  fileprivate static func zoomAndState(_ d: Driver) {
    let name = "zoom-and-state"
    let sv = d.wc.scrollView
    sv.magnification = 0.5
    d.click(NSPoint(x: 0, y: 600))
    d.key("=", code: 29, mods: .shift)
    // the zoom springs there
    d.later(1.2) {
      if abs(sv.magnification - 1) > 0.001 { finish(name, "⇧0 left zoom at \(sv.magnification)") }
      d.wc.place(origin: NSPoint(x: -300, y: -200), zoom: 0.75)
      if (d.wc.document as? NSDocument)?.isDocumentEdited == true { finish(name, "scrolling edited the document") }
      let archiver = NSKeyedArchiver(requiringSecureCoding: false)
      d.wc.window(d.window, willEncodeRestorableState: archiver)
      archiver.finishEncoding()
      d.wc.place(origin: .zero, zoom: 1)
      guard let unarchiver = try? NSKeyedUnarchiver(forReadingFrom: archiver.encodedData) else { finish(name, "no state") }
      unarchiver.requiresSecureCoding = false
      d.wc.window(d.window, didDecodeRestorableState: unarchiver)
      let o = d.canvas.showing.origin
      if abs(sv.magnification - 0.75) > 0.001 || abs(o.x + 300) > 1 || abs(o.y + 200) > 1 {
        finish(name, "restored to \(o) at \(sv.magnification)")
      }
      d.model.perform("Move") { b in for i in b.cards.indices { b.cards[i].x += 96_000 } }
      d.wc.window(d.window, didDecodeRestorableState: unarchiver)
      if !d.canvas.showing.intersects(d.canvas.doc(d.canvas.frontRect(d.board.cards[0]))) { finish(name, "restored out of sight of its cards, at \(d.canvas.showing)") }
      finish(name, nil)
    }
  }
}

extension SelfTest {
  /// A click in the Dock brings back the only window from there. A start or that click with no window brings the board shown last, or with it gone a window without one, whose
  /// commands are off but for ⌘N. The Boards window of builds before the sidebar, and a window without a board, are left out
  /// of what the next start brings back.
  @MainActor fileprivate static func boardsBack(_ d: Driver) {
    let name = "boards-back"
    guard let restorer = d.window.restorationClass, let id = d.wc.boardID else { finish(name, "the window has nothing to bring it back") }
    let lib = Library.shared!, store = lib.spaces.local.store
    /// The Dock's own event, so that AppKit says whether there are windows, and does its part.
    func click() {
      let e = NSAppleEventDescriptor(eventClass: AEEventClass(kCoreEventClass), eventID: AEEventID(kAEReopenApplication),
        targetDescriptor: .currentProcess(), returnID: AEReturnID(kAutoGenerateReturnID), transactionID: AETransactionID(kAnyTransactionID))
      do { try e.sendEvent(options: .noReply, timeout: 1) } catch { finish(name, "no click in the Dock: \(error)") }
    }
    func dock() -> BoardWindowController {
      click()
      let all = NSApp.windows.compactMap { $0.windowController as? BoardWindowController }.filter { $0.window!.isVisible }
      guard all.count == 1 else { finish(name, "the Dock’s click with no window left \(all.count)") }
      return all[0]
    }
    let archiver = NSKeyedArchiver(requiringSecureCoding: true)
    archiver.finishEncoding()
    guard let state = try? NSKeyedUnarchiver(forReadingFrom: archiver.encodedData) else { finish(name, "no state") }
    for window in ["boards", "board"] {
      restorer.restoreWindow(withIdentifier: NSUserInterfaceItemIdentifier(window), state: state) { window, _ in
        if let window { finish(name, "brought back \(window.title)") }
      }
    }
    d.window.miniaturize(nil)
    d.later(1.5) { MainActor.assumeIsolated {
      if !d.window.isMiniaturized { finish(name, "the window does not go to the Dock") }
      click()
      d.later(1.5) { MainActor.assumeIsolated {
        if d.window.isMiniaturized || !d.window.isVisible { finish(name, "the Dock’s click left the only window there") }
        closed()
      } }
    } }
    func closed() {
      d.wc.close()
      d.later { MainActor.assumeIsolated {
        let back = dock()
        if back.boardID != id { finish(name, "the Dock’s click brought \(back.boardID ?? "no board"), not the one shown last") }
        back.close()
        store.deleteBoard(id)
        d.later { MainActor.assumeIsolated {
          let empty = dock(), e = Driver(empty)
          if empty.boardID != nil || !empty.listShown { finish(name, "with the board shown last gone, the window shows \(empty.window!.title), its list \(empty.listShown)") }
          for (key, mods) in [("f", NSEvent.ModifierFlags.command), ("+", .command), ("0", .command), ("l", [.command, .option])] where e.enabled(key, mods: mods) {
            finish(name, "⌘\(key) is on without a board")
          }
          if empty.window!.toolbar!.items.first(where: { $0.itemIdentifier == .newLane })!.isEnabled { finish(name, "New Lane is on without a board") }
          d.later(0.5) { MainActor.assumeIsolated {
            shot(e, "no-board")
            (NSApp.delegate as! AppDelegate).newBoard(nil)
            if dock() !== empty || empty.boardID == nil || empty.boardID != store.boards.first?.id { finish(name, "⌘N did not show the new board in the window without one") }
            if (empty.window!.firstResponder as? NSTextView)?.string != "New Board" { finish(name, "a new board’s name is not ready to be typed") }
            finish(name, nil)
          } }
        } }
      } }
    }
  }

  /// A board closed and opened again shows what was in the middle of its window in the middle, at the zoom it had, also
  /// when its find bar was open or its window smaller; fitted once its cards lie elsewhere. The only board open, deleted
  /// on another device or gone with its space, leaves its window with none; moved to a space, the window shows it on.
  @MainActor fileprivate static func reopens(_ d: Driver) {
    let name = "reopens", store = Library.shared.spaces.local.store
    guard let id = (d.wc.document as? BoardDocument)?.boardID, let card = store.board(id).cards.first?.id else { finish(name, "fixture missing") }
    func open() -> BoardWindowController {
      guard let wc = Library.shared.open(id) else { finish(name, "the board does not open") }
      return wc
    }
    func middle(_ wc: BoardWindowController) -> NSPoint { NSPoint(x: wc.canvas.showing.midX, y: wc.canvas.showing.midY) }
    func moveCard(_ x: Double) { store.apply([card: .fields(["pos": .array([.number(x), .number(0)])])]) }
    func check(_ what: String, _ wc: BoardWindowController, at want: NSPoint) {
      let m = middle(wc), z = wc.scrollView.magnification
      if abs(z - 0.75) > 0.001 || abs(m.x - want.x) > 1 || abs(m.y - want.y) > 1 { finish(name, "\(what): opened with \(m) in the middle at \(z), not \(want) at 0.75") }
    }
    func checkFitted(_ what: String, _ wc: BoardWindowController) {
      let c = wc.canvas
      if !c.showing.contains(c.doc(c.frontRect(c.board.cards[0]))) { finish(name, "\(what): opened at \(c.showing), out of sight of its card") }
    }
    let waysToClose: [(String, (BoardWindowController) -> Void)] = [
      ("the same window", { _ in }),
      ("closed with the find bar open", { wc in
        let item = NSMenuItem()
        item.tag = NSTextFinder.Action.showFindInterface.rawValue
        wc.performTextFinderAction(item)
        if !wc.scrollView.isFindBarVisible { finish(name, "no find bar") }
      }),
    ]
    var steps: [() -> Void] = []
    var wc = d.wc, was = NSPoint.zero
    for (what, change) in waysToClose {
      steps.append {
        wc.place(origin: NSPoint(x: -300, y: -200), zoom: 0.75)
        was = middle(wc)
        Library.shared.places[id] = nil
        change(wc)
      }
      steps.append {
        if Library.shared.places[id] == nil { finish(name, "\(what): its place was not kept once it was at rest") }
        wc.close()
        wc = open()
      }
      steps.append { check(what, wc, at: was) }
    }
    steps.append { wc.window?.setContentSize(NSSize(width: 700, height: 500)) }
    steps.append {
      // closed before it has rested there
      wc.place(origin: NSPoint(x: -200, y: -100), zoom: 0.75)
      was = middle(wc)
      wc.close()
      wc = open()
    }
    steps.append {
      check("closed in a smaller window", wc, at: was)
      wc.close()
      moveCard(90_000)
      wc = open()
    }
    steps.append {
      checkFitted("its card moved while it was closed", wc)
      let space = HeldServer.space()
      @MainActor func empty(_ what: String) {
        if !Library.shared.documents.isEmpty { finish(name, "\(what): the board stays open") }
        if wc.boardID != nil || !wc.window!.isVisible || !wc.listShown { finish(name, "\(what): the only window is \(wc.window!.isVisible ? "there" : "gone"), its list \(wc.listShown ? "open" : "closed")") }
      }
      Library.shared.move(id, to: space)
      if Library.shared.documents.map(\.windowController) != [wc] { finish(name, "moved to a space, the board is not in its window alone") }
      if wc.listShown { finish(name, "a board moved here opened the list") }
      Library.shared.leave(space)
      empty("gone with its space")
      let last = store.createBoard(title: "Last")
      if Library.shared.open(last) !== wc { finish(name, "the window without a board did not take the next") }
      elsewhere(Library.shared.spaces.local, last) { store.deleteBoard(last) }
      empty("deleted elsewhere")
      finish(name, nil)
    }
    func next() { d.later(0.5) { steps.removeFirst()(); if !steps.isEmpty { next() } } }
    next()
  }

  /// One window shows one board after another, each where it was left. What is typed in the board left is saved, and all
  /// that belongs to a board follows the one shown: Undo, Find, the zoom, the title, the others' badges, the sign for a
  /// server out of reach, what others are told, a deletion elsewhere, a move, a quit and what brings the window back. A
  /// board's steps wait for it to be shown again, but not past a move. A board that another
  /// window shows comes to this one too.
  @MainActor fileprivate static func boardSwap(_ d: Driver) {
    let name = "board-swap", lib = Library.shared!, store = lib.spaces.local.store
    skipUnlessVisible(name, d)
    let pasteboard = NSPasteboard(name: .find), searched = pasteboard.string(forType: .string)
    func done(_ failure: String?) -> Never {
      pasteboard.clearContents()
      if let searched { pasteboard.setString(searched, forType: .string) }
      finish(name, failure)
    }
    func board(_ text: String) -> Board { Board(cards: [Card(id: newID(), x: 0, y: 0, text: text), Card(id: newID(), x: 480, y: 0, text: "Other")]) }
    let space = HeldServer.space(), first = d.wc.boardID!
    let shared = space.store.createBoard(title: "Shared", contents: board("Theirs")), mine = store.board(first).cards[0].id
    let theirs = space.store.board(shared).cards[0].id
    lib.places[shared] = Place(x: 300, y: 200, zoom: 0.5)
    /// The window under test; another once its board was closed.
    var o = d
    func sign(_ id: NSToolbarItem.Identifier) -> Bool { o.window.toolbar?.items.first { $0.itemIdentifier == id }?.isHidden == false }
    func swap(_ id: String, _ what: String) {
      let frame = o.window.frame
      if lib.open(id, in: o.wc) !== o.wc { done("\(what): the board is not in the window it was asked for in") }
      if o.wc.boardID != id || (o.wc.document as? BoardDocument)?.boardID != id { done("\(what): the window shows another board") }
      if o.window.frame != frame { done("\(what): the window went from \(frame) to \(o.window.frame)") }
      if o.canvas.window !== o.window || o.window.firstResponder !== o.canvas { done("\(what): the board has not the keyboard, but \(String(describing: o.window.firstResponder))") }
      if o.window.undoManager !== o.model.undoManager { done("\(what): the window undoes on another board") }
      // as AppKit does before the frame that shows it
      o.window.layoutIfNeeded()
      if o.canvas.cardLayers.isEmpty { done("\(what): no card is drawn") }
    }
    func at(_ what: String, _ want: Place) {
      if !o.wc.board!.here.isNear(want) { done("\(what): the board is at \(o.wc.board!.here), not \(want)") }
    }
    func undoes(_ what: String, _ want: String...) { if o.undoes() != want { done("\(what): Edit has \(o.undoes()), not \(want)") } }
    func titled(_ want: String) { if o.window.title != want { done("the window's title is “\(o.window.title)”, not “\(want)”") } }
    /// The live layer's `label`: what others are told once connected.
    func live(_ label: String) -> String {
      space.live.flatMap { l in Mirror(reflecting: l).children.first { $0.label == label } }.map { "\($0.value)" } ?? "no live layer"
    }
    func find(_ word: String) {
      o.key("f", code: 3, mods: .command)
      d.later(0.4) {
        guard let field = o.window.firstResponder as? NSTextView else { done("⌘F did not focus a find field on the board with “\(word)”") }
        field.selectAll(nil)
        o.type(word)
      }
    }
    var was = Place(x: 0, y: 0, zoom: 1), state = Data(), copy = "", moved = ""
    weak var left: BoardViewController?
    weak var canvas: CanvasView?
    // AppKit's shared finder and the turn's pool let go of a board only later
    func gone(_ what: String) { if left != nil || canvas != nil { done("\(what): the board left is still there") } }
    let steps: [(Double, @MainActor () -> Void)] = [
      (0.5, {
        o.wc.place(origin: NSPoint(x: -200, y: -100), zoom: 0.75)
        was = o.wc.board!.here
        o.canvas.beginEdit(mine)
        o.type(" typed")
        (left, canvas) = (o.wc.board, o.canvas)
        // at once, before what is typed or where the board is has been kept
        swap(shared, "to the shared board")
        at("to the shared board", Place(x: 300, y: 200, zoom: 0.5))
        titled("Shared — Held")
        if store.board(first).card(mine)?.text != "Needle typed" { done("what was typed on the board left is “\(store.board(first).card(mine)?.text ?? "")”") }
        if lib.places[first]?.isNear(was) != true { done("the board left at \(was) is kept at \(String(describing: lib.places[first]))") }
        if lib.documents.map(\.boardID) != [shared] { done("open are \(lib.documents.map(\.boardID))") }
        if sign(.offline) || sign(.people) { done("a sign shows on the shared board already") }
      }),
      (0.5, {
        at("the shared board at rest", Place(x: 300, y: 200, zoom: 0.5))
        shot(o, "swap-shared")
        if !HeldServer.release() { done("no sync was waiting") }
        o.wc.showPeople([Person(device: "AA", name: "Ida")])
        o.model.perform("Colour") { $0.cards[0].color = 3 }
      }),
      (0.5, {
        if !sign(.offline) || !sign(.people) { done("the shared board shows no sign: its server's \(sign(.offline)), the others' \(sign(.people))") }
        gone("a board left in an edit")
        (left, canvas) = (o.wc.board, o.canvas)
        swap(first, "back")
        at("back", was)
        if sign(.offline) || sign(.people) { done("back on this Mac's board, the shared one's sign shows: its server's \(sign(.offline)), the others' \(sign(.people))") }
        undoes("back", "Undo Edit Card", "-")
        o.key("z", code: 6, mods: .command)
        if o.board.card(mine)?.text != "Needle" { done("⌘Z back on a board left “\(o.board.card(mine)?.text ?? "")”") }
        undoes("after ⌘Z", "-", "Redo Edit Card")
        o.key("z", code: 6, mods: [.command, .shift])
        if o.board.card(mine)?.text != "Needle typed" { done("⇧⌘Z back on a board left “\(o.board.card(mine)?.text ?? "")”") }
        if space.store.board(shared).card(theirs)?.color != 3 { done("⌘Z went to the board left") }
      }),
      (0.5, {
        shot(o, "swap-back")
        find("needle")
      }),
      (1.2, {
        if !o.wc.scrollView.isFindBarVisible { done("no find bar") }
        gone("a board left at rest")
        (left, canvas) = (o.wc.board, o.canvas)
        swap(shared, "with Find open")
        undoes("with Find open", "Undo Colour", "-")
        if o.wc.scrollView.isFindBarVisible { done("the board gone to has the other's find bar") }
        find("theirs")
      }),
      (1.2, {
        o.key("\u{1b}", code: 53)
        if o.canvas.selection != [theirs] { done("Esc in Find selected \(o.canvas.selection) on the board shown") }
        o.key("=", code: 24, mods: .command)
        o.key("+", code: 24, mods: .command)
        HeldServer.answers = true
        HeldServer.relay = "wss://held.invalid/"
        lib.spaces.retryAll(changed: true)
      }),
      (1.5, {
        if abs(o.wc.scrollView.magnification - 0.625) > 0.001 { done("⌘+ took the board shown to \(o.wc.scrollView.magnification), not 0.625") }
        gone("a board left with Find open")
        o.canvas.onPointer?(NSPoint(x: 10, y: 20))
        if !live("presence").contains(shared) || !live("cursor").contains(shared) { done("others are told of \(live("presence")) and \(live("cursor")), not of the shared board") }
        swap(first, "from a live board")
        if live("presence").contains(shared) || live("cursor").contains(shared) { done("others are told of the board left: \(live("presence")), \(live("cursor"))") }
        // a board that another window shows
        copy = store.createBoard(title: "Second", contents: board("Second"))
        guard let second = lib.open(copy), second !== o.wc else { done("a board opened in no window has none of its own") }
        swap(copy, "beside its other window")
        if second.boardID != copy || lib.documents.count != 1 { done("a board shown here too left its other window") }
        swap(first, "back from beside its other window")
        second.canvas.model.perform("Colour") { $0.cards[0].color = 5 }
        second.window?.performClose(nil)
        if lib.documents.count != 1 { done("a window closed left \(lib.documents.count) boards open") }
        swap(copy, "once its own window is closed")
        undoes("once its own window is closed", "Undo Colour", "-")
        o.key("z", code: 6, mods: .command)
        if o.board.cards[0].color != 1 { done("⌘Z left colour \(o.board.cards[0].color), once the board's own window was closed") }
        // as this Mac's quit and start do
        let archiver = NSKeyedArchiver(requiringSecureCoding: true)
        o.wc.place(origin: NSPoint(x: -120, y: -60), zoom: 1.5)
        o.wc.window(o.window, willEncodeRestorableState: archiver)
        archiver.finishEncoding()
        state = archiver.encodedData
        guard let id = o.window.identifier, let restorer = o.window.restorationClass, let decoder = try? NSKeyedUnarchiver(forReadingFrom: state) else {
          done("nothing brings the window back")
        }
        o.wc.close()
        restorer.restoreWindow(withIdentifier: id, state: decoder) { window, _ in
          guard let wc = window?.windowController as? BoardWindowController, wc.boardID == copy else { done("brought back \(window?.title ?? "no window"), not the board shown last") }
          wc.window(window!, didDecodeRestorableState: decoder)
          wc.showWindow(nil)
          o = Driver(wc)
        }
      }),
      (0.5, {
        let p = o.canvas.showing.origin
        if abs(p.x + 120) > 1 || abs(p.y + 60) > 1 || o.wc.scrollView.magnification != 1.5 { done("brought back at \(p), \(o.wc.scrollView.magnification)") }
        undoes("the last window closed and brought back", "-", "Redo Colour")
        swap(first, "in a window brought back")
        undoes("in a window brought back", "Undo Edit Card", "-")
        elsewhere(lib.spaces.local, copy) { store.deleteBoard(copy) }
        if o.wc.document == nil || !o.window.isVisible { done("a board left, deleted elsewhere, closed the window") }
        lib.move(first, to: space)
        moved = lib.documents.first?.boardID ?? ""
        guard lib.documents.count == 1, let wc = lib.documents[0].windowController, space.store.board(moved).cards.contains(where: { $0.text == "Needle typed" }) else {
          done("moved, the board shown has \(lib.documents.count) windows")
        }
        o = Driver(wc)
        undoes("after a move", "-", "-")
      }),
      (0.5, {
        swap(shared, "after a move")
        undoes("after a move", "Undo Colour", "-")
        elsewhere(space, shared) { space.store.deleteBoard(shared) }
        if !lib.documents.isEmpty { done("the board shown, deleted elsewhere, stays open") }
        if !o.window.isVisible || o.wc.boardID != nil { done("the last board, deleted elsewhere, left no window") }
        copy = store.createBoard(title: "Third", contents: board("Third"))
        guard let wc = lib.open(moved) else { done("the moved board does not open") }
        o = Driver(wc)
        // the list, which the window had alone, has kept it
        o.window.makeFirstResponder(o.canvas)
      }),
      (0.5, {
        swap(copy, "before a quit")
        o.wc.place(origin: NSPoint(x: -90, y: -30), zoom: 1)
        let there = o.wc.board!.here
        o.canvas.beginEdit(store.board(copy).cards[0].id)
        o.type(" at the quit")
        lib.quit()
        if store.board(copy).cards.first?.text != "Third at the quit" { done("a quit saved “\(store.board(copy).cards.first?.text ?? "")” of the board shown") }
        if lib.places[copy]?.isNear(there) != true { done("a quit kept the board shown at \(String(describing: lib.places[copy]))") }
        done(nil)
      }),
    ]
    func next(_ i: Int) {
      d.later(steps[i].0) { MainActor.assumeIsolated { steps[i].1(); if i + 1 < steps.count { next(i + 1) } } }
    }
    next(0)
  }

  /// One board in two windows. What is typed or dragged in one shows in the other at once, which keeps its place, zoom,
  /// selection and Find. Writing goes on as the other window gets the keys and a click selects there, and is finished
  /// before anything else is written, dragged or undone there; the same card goes on there with its text. Undo is the
  /// board's in both windows and moves only the one it was asked in. A window closed or gone to another board, though
  /// written in, leaves the other whole. Others see one pointer, and the notice of an edit they ended comes to the window
  /// written in. A move takes both windows along, a deletion leaves one at the least, and sleep and a quit lose nothing.
  @MainActor fileprivate static func twoWindows(_ d: Driver) {
    let name = "two-windows", lib = Library.shared!, store = lib.spaces.local.store
    skipUnlessVisible(name, d)
    func done(_ failure: String?) -> Never { finish(name, failure) }
    func check(_ ok: Bool, _ what: @autoclosure () -> String) { if !ok { done(what()) } }
    var id = d.wc.boardID!, a = d, b = d
    let card = store.board(id).cards[0].id, beside = store.board(id).cards[1].id, lane = store.board(id).lanes[0].id
    var doc: BoardDocument { a.wc.document as! BoardDocument }
    func text(_ o: Driver) -> String { o.board.card(card)?.text ?? "none" }
    func another() -> Driver {
      guard let wc = lib.open(id, in: nil) else { done("no second window") }
      wc.window!.layoutIfNeeded()
      return Driver(wc)
    }
    /// An app not in front has no key window to make.
    func goTo(_ o: Driver) {
      o.window.makeKeyAndOrderFront(nil)
      if !o.window.isKeyWindow { NotificationCenter.default.post(name: NSWindow.didBecomeKeyNotification, object: o.window) }
    }
    /// The windows' titles are the board's, each with its number.
    func titled(_ what: String, _ numbers: String...) {
      let g = lib.spaces.group(of: id)!, want = numbers.map { g.store.title(of: id)! + $0 + (g.space == nil ? "" : " — \(g.name)") }
      let titles = doc.boardWindows.map { $0.window!.title }
      check(titles == want, "\(what): the titles are \(titles), not \(want)")
    }
    func undoes(_ o: Driver, _ what: String, _ want: String...) { check(o.undoes() == want, "\(what): Edit has \(o.undoes()), not \(want)") }
    func undo(_ o: Driver) { o.key("z", code: 6, mods: .command) }
    func write(_ o: Driver, _ text: String) {
      o.canvas.beginEdit(card)
      o.type(text)
    }
    let ground = NSPoint(x: 700, y: 320)
    var space: Spaces.Group!, other = ""
    let steps: [(Double, @MainActor () -> Void)] = [
      (0.5, {
        b = another()
        check(b.wc !== a.wc && b.wc.boardID == id && lib.documents.count == 1 && doc.boardWindows.count == 2, "the board has \(doc.boardWindows.count) windows, \(lib.documents.count) boards are open")
        check(a.model === b.model && a.window.undoManager === b.window.undoManager, "the windows are not on one board")
        titled("two windows", "", ":2")
      }),
      (0.5, {
        a.wc.place(origin: NSPoint(x: -100, y: -100), zoom: 1)
        b.wc.place(origin: NSPoint(x: -300, y: -200), zoom: 0.5)
        let at = (a.wc.board!.here, b.wc.board!.here)
        a.canvas.selection = [beside]
        goTo(a)
        write(a, " typed\nand more")
        check(b.canvas.selection.isEmpty && b.canvas.heights == a.canvas.heights, "the other window measures or selects otherwise")
        check(b.canvas.cardLayers[card]?.rect == b.canvas.doc(b.canvas.drawnRect(b.board.card(card)!)), "the other window draws the card at \(String(describing: b.canvas.cardLayers[card]?.rect))")
        goTo(b)
        b.click(ground)
        b.click(NSPoint(x: 500, y: 10))
        check(a.canvas.editingID == card && b.canvas.selection == [beside], "a click in the other window ended the writing, or selected \(b.canvas.selection)")
        b.click(NSPoint(x: 10, y: 10))
        check(a.canvas.editingID == card && b.canvas.selection == [card] && b.canvas.drag == nil, "a click on the card written in ended the writing")
        check(a.wc.board!.here == at.0 && b.wc.board!.here == at.1, "a window moved")
        undoes(b, "beside the writing", "Undo Edit Card", "-")
        b.doubleClick(NSPoint(x: 10, y: 10))
        check(a.canvas.editing == nil && b.canvas.editingID == card && b.canvas.editing?.view.string == "Needle typed\nand more", "the card did not go on in the other window")
        check(a.window.firstResponder === a.canvas, "the window written in left its keys with \(String(describing: a.window.firstResponder))")
        b.type(" on")
        check(text(a) == "Needle typed\nand more on", "the card reads “\(text(a))”")
      }),
      (0.5, {
        shot(a, "two-windows-beside")
        shot(b, "two-windows-writing")
        undo(b)
        check(b.canvas.editingID == card && text(b) == "Needle typed\nand more", "⌘Z in the window written in left “\(text(b))”")
        b.key("z", code: 6, mods: [.command, .shift])
        check(text(b) == "Needle typed\nand more on", "⇧⌘Z in the window written in left “\(text(b))”")
        // out of its sight: the undo in the other goes nowhere here
        b.wc.place(origin: NSPoint(x: 4000, y: 3000), zoom: 1)
        let there = b.wc.board!.here
        goTo(a)
        undo(a)
        check(b.canvas.editing == nil && text(a) == "Needle typed\nand more", "⌘Z in the other window left “\(text(a))”")
        undoes(a, "after ⌘Z", "Undo Edit Card", "Redo Edit Card")
        undoes(b, "after ⌘Z", "Undo Edit Card", "Redo Edit Card")
        undo(a)
        check(text(a) == "Needle", "a second ⌘Z left “\(text(a))”")
        check(b.wc.board!.here == there && b.canvas.showing.minX == 4000, "⌘Z in one window moved the other")
        b.wc.place(origin: NSPoint(x: -300, y: -200), zoom: 0.5)
        goTo(b)
        b.key("z", code: 6, mods: [.command, .shift])
        check(text(a) == "Needle typed\nand more", "⇧⌘Z in the other window left “\(text(a))”")
      }),
      (0.5, {
        write(a, "!")
        let from = NSPoint(x: 500, y: 10)
        b.mouse(.leftMouseDown, from)
        for x in stride(from: 500.0, through: 605, by: 15) { b.mouse(.leftMouseDragged, NSPoint(x: x, y: 170)) }
        check(a.canvas.editing == nil && text(a).hasSuffix("!"), "the drag did not finish the writing")
        for o in [a, b] {
          guard let r = o.canvas.cardLayers[beside]?.rect else { done("the card dragged is not drawn") }
          check(abs(r.minX - 585) < 1 && abs(r.minY - 160) < 1, "the card dragged is drawn at \(r.origin)")
        }
        b.mouse(.leftMouseUp, NSPoint(x: 605, y: 170))
        for o in [a, b] { check(o.canvas.cardLayers[beside]?.rect?.origin == NSPoint(x: 576, y: 168), "the card let go is drawn at \(String(describing: o.canvas.cardLayers[beside]?.rect))") }
        undoes(a, "after a drag in the other window", "Undo Move", "-")
        a.canvas.beginRename(lane)
        a.type("Named")
        undoes(b, "beside a lane's name", "Undo Rename Lane", "-")
        b.doubleClick(NSPoint(x: 0, y: 400))
        check(a.board.lane(lane)?.title == "Named" && a.canvas.renaming == nil && b.canvas.editing != nil, "a new card did not finish the lane's name")
        // left blank, it goes, and with it nothing to undo
        undoes(a, "beside a blank card", "Undo Rename Lane", "-")
        undo(a)
        check(a.board.lane(lane)?.title == "Doing" && a.board.cards.count == 2, "⌘Z beside a blank card left \(a.board.cards.count) cards and “\(a.board.lane(lane)?.title ?? "")”")
        b.key("f", code: 3, mods: .command)
      }),
      (0.5, {
        check(b.wc.scrollView.isFindBarVisible && !a.wc.scrollView.isFindBarVisible, "Find is not the one window's own")
        b.window.makeFirstResponder(b.canvas)
        write(a, " closed")
        a.window.performClose(nil)
        a = b
        check(lib.documents.count == 1 && doc.boardWindows.map(\.window) == [b.window], "a window closed left \(doc.boardWindows.count)")
        check(text(b).hasSuffix("! closed"), "a window closed left “\(text(b))”")
        titled("a window closed", "")
        undoes(b, "a window closed", "Undo Edit Card", "-")
        // stacked as the window left measures
        b.model.perform("Lane") { $0.cards[1].x = 984; $0.cards[1].y = 400 }
        check(b.board.card(beside)?.y == 72, "a window closed left the lane unstacked, the card at \(b.board.card(beside)?.y ?? -1)")
        undo(b)
        undo(b)
        check(text(b).hasSuffix("!"), "⌘Z once a window closed left “\(text(b))”")
        a = another()
      }),
      (0.5, {
        check(store.board(id).card(card)?.text == text(b), "stored is “\(store.board(id).card(card)?.text ?? "")”, not “\(text(b))”")
        other = store.createBoard(title: "Other", contents: Board(cards: [Card(id: newID(), x: 0, y: 0, text: "Other")]))
        write(b, " gone")
        check(lib.open(other, in: b.wc) === b.wc && b.wc.boardID == other && lib.documents.count == 2, "one window did not go to another board")
        check(text(a).hasSuffix("! gone") && a.canvas.editing == nil && !a.model.inGesture && a.window.undoManager === a.model.undoManager, "the window that stayed has “\(text(a))”")
        undoes(a, "the other window gone", "Undo Edit Card", "-")
        titled("the other window gone", "")
        undoes(b, "gone to another board", "-", "-")
        check(lib.open(id, in: b.wc) === b.wc && lib.documents.count == 1 && doc.boardWindows.count == 2, "the window did not come back")
        // asleep and awake, the writing goes on
        write(a, " asleep")
        let nc = NSWorkspace.shared.notificationCenter
        nc.post(name: NSWorkspace.willSleepNotification, object: nil)
        check(a.canvas.editingID == card && store.board(id).card(card)?.text == text(a), "asleep, “\(store.board(id).card(card)?.text ?? "")” is stored")
        nc.post(name: NSWorkspace.didWakeNotification, object: nil)
        HeldServer.answers = true
        HeldServer.relay = "wss://held.invalid/"
        space = HeldServer.space()
        a.wc.place(origin: NSPoint(x: -100, y: -100), zoom: 1)
        b.wc.place(origin: NSPoint(x: -300, y: -200), zoom: 0.5)
        let at = [a, b].map { $0.wc.board!.here }
        lib.move(id, to: space)
        id = a.wc.boardID ?? ""
        check(space.store.title(of: id) != nil && b.wc.boardID == id && lib.documents.count == 1 && doc.boardWindows.count == 2, "a move left a window behind")
        check(zip([a, b], at).allSatisfy { $0.wc.board!.here.isNear($1) }, "a move left the windows at \([a, b].map { $0.wc.board!.here }), not \(at)")
        check(a.board.cards.contains { $0.text.hasSuffix(" asleep") }, "a move lost what was typed")
        titled("moved to a space", "", ":2")
        space.store.renameBoard(id, "Moved")
        titled("renamed", "", ":2")
      }),
      (1.5, {
        guard let live = space.live else { done("no live layer") }
        func cursor() -> String { Mirror(reflecting: live).children.first { $0.label == "cursor" }.map { "\($0.value)" } ?? "none" }
        @MainActor func point(_ o: Driver, _ x: Double) {
          o.canvas.core.hover(at: Point(x: x, y: 0))
          o.canvas.onPointer?(NSPoint(x: x, y: 0))
        }
        goTo(a)
        point(a, 11)
        point(b, 22)
        check(cursor().contains("11.0"), "others see the pointer \(cursor()), not the front window's")
        goTo(b)
        check(cursor().contains("22.0"), "others see the pointer \(cursor()), not that of the window gone to")
        // theirs reaches both windows, the notice the one written in
        let mine = a.board.cards.first { $0.text.hasSuffix(" asleep") }!.id
        goTo(a)
        a.canvas.beginEdit(mine)
        a.type(" and more")
        doc.binding.flush()
        elsewhere(space, id) { space.store.apply([mine: .fields(["text": .string("Theirs")])]) }
        check(a.canvas.editing == nil && b.board.card(mine)?.text == "Theirs", "an edit others ended left “\(b.board.card(mine)?.text ?? "")”")
        check(b.window.attachedSheet == nil && b.wc.whenKey.isEmpty, "the notice came to the window not written in")
        goTo(a)
      }),
      (0.7, {
        check(a.window.attachedSheet != nil, "no notice in the window written in")
        a.window.endSheet(a.window.attachedSheet!)
        elsewhere(space, id) { space.store.deleteBoard(id) }
        let shown = [a, b].filter { $0.window.isVisible }
        check(lib.documents.isEmpty && shown.count == 1 && shown[0].wc.boardID == nil, "a board deleted elsewhere left \(shown.count) windows and \(lib.documents.count) boards")
        a = shown[0]
        // deleted here, the window it was asked in goes on to the next
        id = store.createBoard(title: "Third", contents: Board(cards: [Card(id: card, x: 0, y: 0, text: "Third")]))
        lib.open(id, in: a.wc)
        b = another()
        lib.delete(id, in: lib.spaces.local, from: b.wc)
        check(b.wc.boardID == other && b.window.isVisible && !a.window.isVisible && lib.documents.count == 1, "a board deleted here left \(lib.documents.count) boards, the window at \(b.wc.boardID ?? "none")")
        // the next one, though another window shows it
        id = store.createBoard(title: "Beside", contents: Board(cards: [Card(id: card, x: 0, y: 0, text: "Beside")]))
        a = another()
        lib.delete(id, in: lib.spaces.local, from: a.wc)
        check([a, b].allSatisfy { $0.window.isVisible && $0.wc.boardID == other }, "of two boards, each in its window, one deleted left the windows at \([a, b].map { $0.wc.boardID ?? "none" })")
        a.window.performClose(nil)
      }),
      (0.5, {
        id = store.createBoard(title: "Fourth", contents: Board(cards: [Card(id: card, x: 0, y: 0, text: "Fourth")]))
        lib.open(id, in: b.wc)
        a = another()
      }),
      (0.5, {
        a.wc.place(origin: NSPoint(x: -100, y: -100), zoom: 1)
        b.wc.place(origin: NSPoint(x: -300, y: -200), zoom: 0.5)
        goTo(a)
        write(b, " at the quit")
        lib.quit()
        check(store.board(id).card(card)?.text == "Fourth at the quit", "a quit saved “\(store.board(id).card(card)?.text ?? "")”")
        check(lib.places[id]?.isNear(a.wc.board!.here) == true, "a quit kept the board at \(String(describing: lib.places[id]))")
        done(nil)
      }),
    ]
    func next(_ i: Int) {
      d.later(steps[i].0) { MainActor.assumeIsolated { steps[i].1(); if i + 1 < steps.count { next(i + 1) } } }
    }
    next(0)
  }

  /// The list in the board's window. Open or closed, it leaves the zoom and what is at the board's left edge, also on the
  /// way. A click and the arrows show a board, save what was typed on the one left and leave the keyboard in the list; run
  /// through fast, they show only the last. A board that another window shows comes to this one too.
  /// After a double-click, ⌘Z takes back the last step on the board in either window. A space's name marked is
  /// where ⌘N makes a board. ⌘Z in a rename changes no board, and the board of a second window, deleted, takes that
  /// window along.
  @MainActor fileprivate static func boardList(_ d: Driver) {
    let name = "board-list", lib = Library.shared!, store = lib.spaces.local.store, first = d.wc.boardID!
    let card = store.board(first).cards[0].id
    func board(_ text: String) -> Board { Board(cards: [Card(id: newID(), x: 0, y: 0, text: text)]) }
    // the UI test's board is titled by a random UUID, anywhere among the others in the list
    store.renameBoard(first, "c0")
    let ids = ["c1", "c2", "c3", "c4"].map { store.createBoard(title: $0, contents: board($0)) }
    let titled = { (id: String) in store.title(of: id) ?? "no board" }
    var made = ""
    var list: BoardsDriver!
    func fail(_ what: String) -> Never { finish(name, what) }
    func row(_ id: String) -> Int { list.row(id) }
    func click(_ id: String, times: Int = 1) { list.click(id, times: times) }
    func shows(_ what: String, _ id: String) {
      if d.wc.boardID != id { fail("\(what): the window shows \(d.wc.boardID.map(titled) ?? "no board"), not \(titled(id))") }
      if list.outline.selectedRow != row(id) { fail("\(what): the list marks row \(list.outline.selectedRow), not \(titled(id))") }
      if d.window.firstResponder !== list.outline { fail("\(what): the list lost the keyboard to \(String(describing: d.window.firstResponder))") }
    }
    func laneButton() -> CGFloat? {
      func find(_ v: NSView) -> NSView? { v.accessibilityLabel() == "New Lane" ? v : v.subviews.lazy.compactMap(find).first }
      return d.window.contentView?.superview.flatMap(find).map { $0.convert($0.bounds, to: nil).minX }
    }
    var was = NSPoint.zero, second: BoardWindowController!, samples = 0
    /// Looks at the window each 20 ms for 0.6 s: the board's place in its view, and that nothing in the window
    /// goes back on its way or, for New Lane, goes anywhere.
    var edges: [CGFloat] = [], lane: CGFloat?
    func watch(_ what: String, until end: Date? = nil) {
      shot(d, "\(what) \(samples)")
      if end == nil { edges = [] }
      let end = end ?? Date(timeIntervalSinceNow: 0.6)
      edges.append(d.wc.scrollView.convert(d.wc.scrollView.bounds, to: nil).minX)
      if edges != edges.sorted(), edges != edges.sorted(by: >) { fail("\(what): the board’s left edge went to and fro: \(edges)") }
      if let button = laneButton() {
        if let lane, abs(lane - button) > 0.5 { fail("\(what): New Lane went from \(lane) to \(button)") }
        lane = button
      }
      let o = d.canvas.showing.origin
      if abs(o.x - was.x) > 0.7 || abs(o.y - was.y) > 0.7 || d.wc.scrollView.magnification != 0.75 { fail("\(what): the board went from \(was) to \(o) at \(d.wc.scrollView.magnification)") }
      samples += 1
      if Date() < end { d.later(0.02) { MainActor.assumeIsolated { watch(what, until: end) } } }
    }
    let steps: [(Double, @MainActor () -> Void)] = [
      (0.5, {
        if d.wc.scrollView.frame.size != NSSize(width: 1200, height: 800), d.window.screen!.visibleFrame.height > 900 { fail("the board is \(d.wc.scrollView.frame.size)") }
        let content = d.window.contentView!, edge = content.convert(NSPoint(x: 1, y: 300), to: content.superview)
        if content.hitTest(edge) !== d.canvas { fail("a press at the window’s left edge goes to \(String(describing: content.hitTest(edge)))") }
        d.wc.place(origin: NSPoint(x: -200, y: -100), zoom: 0.75)
        was = d.canvas.showing.origin
        d.key("b", code: 11, mods: [.command, .shift])
        watch("the list opening")
      }),
      (1, {
        if !d.wc.listShown || d.wc.scrollView.frame.width > 1200 - 200 { fail("⇧⌘B left the board \(d.wc.scrollView.frame.width) wide") }
        if d.window.firstResponder !== d.wc.list.outline { fail("⇧⌘B left the keyboard with \(String(describing: d.window.firstResponder))") }
        list = BoardsDriver(d)
        shot(d, "list")
        d.key("b", code: 11, mods: [.command, .shift])
        watch("the list closing")
      }),
      (1, {
        if d.wc.listShown || d.wc.scrollView.frame.width != d.window.frame.width { fail("⇧⌘B again left the board \(d.wc.scrollView.frame.width) wide") }
        if d.window.firstResponder !== d.canvas { fail("the list closed kept the keyboard: \(String(describing: d.window.firstResponder))") }
        d.wc.listShown = true
        d.window.layoutIfNeeded()
        d.canvas.beginEdit(card)
        d.type(" typed")
        click(ids[0])
      }),
      (0.5, {
        shows("a click", ids[0])
        if store.board(first).card(card)?.text.hasSuffix(" typed") != true { fail("what was typed on the board left is “\(store.board(first).card(card)?.text ?? "")”") }
        if d.wc.board?.touched == true { fail("the click counts as one on the board") }
        list.stroke("\u{F701}", 125)
      }),
      (0.5, {
        shows("↓", ids[1])
        let zoom = d.wc.scrollView.magnification
        d.key("+", code: 24, mods: .command)
        list.stroke("\u{F700}", 126)
        list.stroke("\u{F701}", 125)
        list.stroke("\u{F701}", 125)
        list.stroke("\u{F701}", 125)
        if abs((lib.places[ids[1]]?.zoom ?? 0) - zoom * 1.25) > 0.001 { fail("a board left on its way from \(zoom) to \(zoom * 1.25) is kept at \(lib.places[ids[1]]?.zoom ?? 0)") }
        if d.wc.boardID == ids[3] { fail("arrows held down show every board") }
      }),
      (0.5, {
        shows("↓ held down", ids[3])
        d.model.perform("Colour") { $0.cards[0].color = 5 }
        click(first, times: 2)
      }),
      (1, {
        guard d.wc.boardID == ids[3], let own = lib.documents.first(where: { $0.boardID == first })?.windowController, own !== d.wc else {
          fail("a double-click left the window with \(d.wc.boardID.map(titled) ?? "no board"), and \(lib.documents.count) windows")
        }
        for (o, name) in [(d, "Colour"), (Driver(own), "Edit Card")] {
          if o.undoes() != ["Undo \(name)", "-"] { fail("after a double-click Edit has \(o.undoes()) on \(titled(o.wc.boardID!)), not Undo \(name)") }
          o.key("z", code: 6, mods: .command)
        }
        if d.board.cards[0].color != 1 { fail("⌘Z after a double-click left the window’s own board as it was") }
        if own.canvas.board.card(card)?.text.hasSuffix(" typed") != false { fail("⌘Z in the double-clicked board’s own window left “\(own.canvas.board.card(card)?.text ?? "")”") }
        own.window?.performClose(nil)
        guard let wc = lib.open(ids[2]), wc !== d.wc else { fail("no window of its own") }
        second = wc
        d.window.orderFront(nil)
        click(ids[2])
      }),
      (0.5, {
        if NSApp.orderedWindows.first(where: \.isVisible) !== d.window || second.boardID != ids[2] { fail("a click on a board that another window shows went to that one") }
        shows("a board that another window shows", ids[2])
        click(ids[3])
      }),
      (0.5, {
        shows("back from a board that another window shows", ids[3])
        elsewhere(lib.spaces.local, ids[2]) { store.deleteBoard(ids[2]) }
        if second.window!.isVisible { fail("the second window outlasts its board") }
        shows("the second window’s board deleted", ids[3])
        d.model.perform("Colour") { $0.cards[0].color = 4 }
        list.stroke("\r", 36)
      }),
      (0.3, {
        if !list.editing() { fail("no rename") }
        d.key("z", code: 6, mods: .command)
        if d.board.cards[0].color != 4 { fail("⌘Z in a rename changed the board") }
        list.stroke("\u{1b}", 53)
        let space = HeldServer.space()
        NotificationCenter.default.post(name: .boardsChanged, object: nil)
        d.wc.list.select(space)
        if lib.currentGroup !== space { fail("the space marked is not where ⌘N makes a board") }
        (NSApp.delegate as! AppDelegate).newBoard(nil)
        guard let id = space.store.boards.first?.id, d.wc.boardID == id else { fail("⌘N made no board in the space marked") }
        made = id
        if !list.editing() { fail("the new board’s name is not ready to be typed") }
      }),
      (0.3, {
        shot(d, "new-board")
        list.stroke("\r", 36)
        d.wc.list.select(lib.spaces.local)
        d.window.makeFirstResponder(d.canvas)
      }),
      (0.3, {
        if list.outline.selectedRow != row(d.wc.boardID!) { fail("the keyboard in the board, the list still marks a space") }
        // by its right end, over the sidebar
        lib.open(ids[3], in: d.wc)
        d.wc.place(origin: NSPoint(x: -100, y: -100), zoom: 1)
        let c = d.canvas.drawnRect(d.board.cards[0]), from = NSPoint(x: c.x + c.w - 30, y: c.y + 12)
        d.drag(from: from, to: NSPoint(x: d.canvas.showing.minX - 100, y: from.y + 48))
      }),
      (1, {
        if !d.canvas.showing.contains(d.canvas.doc(d.canvas.drawnRect(d.board.cards[0]))) { fail("a card let go over the sidebar lies at \(d.board.cards[0].x) with \(d.canvas.showing) in sight") }
        // held at the right edge, which scrolls the board
        let canvas = d.canvas, held = canvas.drawnRect(d.board.cards[0]), at = NSPoint(x: held.x + 20, y: held.y + 12)
        d.mouse(.leftMouseDown, at)
        for x in [at.x + 40, canvas.showing.maxX - 4] { d.mouse(.leftMouseDragged, NSPoint(x: x, y: at.y)) }
        if canvas.edgeScrolling == nil { fail("a card held at the edge scrolls nothing") }
        lib.open(first, in: d.wc)
        if canvas.edgeScrolling != nil { fail("the board left scrolls on") }
        for (id, next) in [(ids[3], made), (made, ids[1])] {
          lib.open(id, in: d.wc)
          lib.delete(id, in: lib.spaces.group(of: id)!, from: d.wc)
          if d.wc.boardID != next { fail("one’s own deletion of a board, with \(next == made ? "one" : "none") after it in the list, went on to \(d.wc.boardID.map(titled) ?? "none")") }
        }
        finish(name, samples < 10 ? "only \(samples) looks at the window" : laneButton() == nil ? "no New Lane found" : nil)
      }),
    ]
    func next(_ i: Int) {
      d.later(steps[i].0) { MainActor.assumeIsolated { steps[i].1(); if i + 1 < steps.count { next(i + 1) } } }
    }
    next(0)
  }

  /// The list opens a board in several windows. A double-click and Open in New Window make one more, also of the board
  /// shown here, at this window's view of it, else where the board was left last; the double-click leaves this window as it
  /// was. A click shows a board here though another window has it. Each window keeps its list open or closed and finds each
  /// board where it left it, and all come back with that, also from what the build before kept. A window without a board
  /// takes the one double-clicked, and stays the only one.
  @MainActor fileprivate static func listWindows(_ d: Driver) {
    let name = "list-windows", lib = Library.shared!, store = lib.spaces.local.store, first = d.wc.boardID!
    let list = BoardsDriver(d)
    store.renameBoard(first, "c0")
    let other = store.createBoard(title: "c1", contents: Board(cards: [Card(id: newID(), x: 0, y: 0, text: "Other")]))
    func check(_ ok: Bool, _ what: @autoclosure () -> String) { if !ok { finish(name, what()) } }
    func all() -> [BoardWindowController] { NSApp.windows.compactMap { $0.windowController as? BoardWindowController }.filter { $0.window!.isVisible } }
    var known: [BoardWindowController] = [d.wc]
    func new(_ what: String, _ id: String, at place: Place? = nil) -> BoardWindowController {
      let made = all().filter { w in !known.contains { $0 === w } }
      check(made.count == 1 && made[0].boardID == id, "\(what) made \(made.count) windows, on \(made.map { $0.boardID ?? "no board" })")
      check(NSApp.orderedWindows.first(where: \.isVisible) === made[0].window, "\(what): the new window is not in front")
      if let place { at("\(what), the new window", made[0], place) } else { begins(what, made[0]) }
      let old = known.map { $0.window!.frame }, f = made[0].window!.frame
      check(!old.contains { abs($0.minX - f.minX) < 1 && abs($0.maxY - f.maxY) < 1 }, "\(what): the new window lies over another at \(f)")
      known.append(made[0])
      return made[0]
    }
    /// To the nearest pixel: a board brought back lies on whole ones, which a 1x screen has half a point off.
    func near(_ x: Double, _ y: Double, _ wc: BoardWindowController) -> Bool {
      max(abs(x), abs(y)) * wc.scrollView.magnification <= 0.5 / wc.window!.backingScaleFactor + 0.001
    }
    func at(_ what: String, _ wc: BoardWindowController, _ want: Place) {
      let h = wc.board!.here
      check(abs(h.zoom - want.zoom) < 0.001 && near(h.x - want.x, h.y - want.y, wc), "\(what): at \(h), not \(want)")
    }
    /// As the window it was opened from begins, however much narrower the screen leaves it.
    func begins(_ what: String, _ wc: BoardWindowController) {
      let o = wc.canvas.showing.origin, was = d.canvas.showing.origin, z = wc.scrollView.magnification
      check(near(o.x - was.x, o.y - was.y, wc) && z == d.wc.scrollView.magnification,
        "\(what): the new window begins at \(o) at \(z), not \(was) at \(d.wc.scrollView.magnification)")
    }
    func shows(_ what: String, _ id: String, _ windows: Int) {
      check(d.wc.boardID == id && list.outline.selectedRow == list.row(id), "\(what): the window shows \(d.window.title), the list marks row \(list.outline.selectedRow)")
      check(all().count == windows, "\(what): there are \(all().count) windows, not \(windows)")
    }
    func close(_ wc: BoardWindowController) {
      wc.close()
      known.removeAll { $0 === wc }
    }
    func state(_ encode: (NSKeyedArchiver) -> Void) -> Data {
      let archiver = NSKeyedArchiver(requiringSecureCoding: true)
      encode(archiver)
      archiver.finishEncoding()
      return archiver.encodedData
    }
    /// As AppKit does, which gives a window its frame first.
    func back(_ state: Data, _ frame: NSRect) -> BoardWindowController {
      var wc: BoardWindowController?
      guard let decoder = try? NSKeyedUnarchiver(forReadingFrom: state) else { finish(name, "no state") }
      BoardRestorer.restoreWindow(withIdentifier: NSUserInterfaceItemIdentifier("board"), state: decoder) { window, _ in
        wc = window?.windowController as? BoardWindowController
        window?.setFrame(frame, display: false)
        if let window { wc?.window(window, didDecodeRestorableState: decoder) }
        wc?.showWindow(nil)
      }
      guard let wc else { finish(name, "a window did not come back") }
      return wc
    }
    let mine = Place(x: 300, y: 200, zoom: 0.75), its = Place(x: 100, y: 100, zoom: 0.5)
    let here = Place(x: 200, y: 50, zoom: 1.25), last = Place(x: 50, y: 60, zoom: 1.5)
    var b: BoardWindowController!, states: [(Data, NSRect)] = []
    let steps: [(Double, @MainActor () -> Void)] = [
      (0.5, {
        // narrower than a window is made, and so near the screen's right edge that the next is narrower still
        let area = d.window.screen!.visibleFrame
        d.window.setFrame(NSRect(x: area.maxX - 900, y: area.maxY - 700, width: 900, height: 700), display: true)
      }),
      (0.5, {
        d.wc.board!.reopen(at: mine)
        list.click(first, times: 2)
      }),
      (1, {
        shows("a double-click on the board shown", first, 2)
        at("a double-click on the board shown", d.wc, mine)
        b = new("a double-click on the board shown", first)
        check(b.window!.frame.width < d.window.frame.width, "the screen left the new window as wide")
        b.board!.reopen(at: its)
        b.listShown = false
        NotificationCenter.default.post(name: NSWindow.didBecomeKeyNotification, object: b.window)
        check(d.wc.listShown, "the list closed in one window closed in the other")
        list.click(other)
      }),
      // past the time in which a place is kept
      (1, {
        shows("a click", other, 2)
        d.wc.board!.reopen(at: here)
        check(b.boardID == first, "the other window lost its board")
        list.click(first)
      }),
      (0.5, {
        shows("a click on a board that another window shows", first, 2)
        check(NSApp.orderedWindows.first(where: \.isVisible) === d.window, "the window clicked in is not in front")
        check((d.wc.document as? BoardDocument)?.front === d.wc, "others see the pointer of the other window")
        at("back on a board that another window shows", d.wc, mine)
        at("beside it", b, its)
        lib.open(other)
      }),
      (0.5, {
        let c = new("a board opened", other, at: here)
        c.board!.reopen(at: last)
        close(c)
        list.click(other, times: 2)
      }),
      (1, {
        shows("a double-click on another board", first, 3)
        at("a double-click on another board", d.wc, mine)
        close(new("a double-click on another board", other, at: last))
        check(lib.places[other]?.isNear(last) == true, "a double-click left the board at \(String(describing: lib.places[other]))")
        // the menu of a row
        let row = list.outline.rect(ofRow: list.row(first)), p = list.outline.convert(NSPoint(x: row.midX, y: row.midY), to: nil)
        let press = NSEvent.mouseEvent(with: .rightMouseDown, location: p, modifierFlags: [], timestamp: ProcessInfo.processInfo.systemUptime,
          windowNumber: d.window.windowNumber, context: nil, eventNumber: 0, clickCount: 1, pressure: 1)!
        guard let menu = list.outline.menu(for: press) else { finish(name, "a row has no menu") }
        list.list.menuNeedsUpdate(menu)
        let i = menu.indexOfItem(withTitle: "Open in New Window")
        check(i >= 0 && menu.item(at: i)?.action != nil, "Open in New Window is off for the board shown: \(menu.items.map(\.title))")
        menu.performActionForItem(at: i)
      }),
      (0.5, {
        shows("Open in New Window", first, 3)
        close(new("Open in New Window", first))
        list.click(other)
      }),
      (0.5, {
        shows("a click after a double-click", other, 2)
        at("a board double-clicked, shown again where it was shown before", d.wc, here)
        list.click(first)
      }),
      (0.5, {
        shows("a click back", first, 2)
        shot(d, "list-windows")
        // as this Mac's quit and start do
        states = [d.wc, b].map { wc in (state { wc.window(wc.window!, willEncodeRestorableState: $0) }, wc.window!.frame) }
        let o = d.canvas.showing.origin
        states.append((state {
          $0.encode(Double(o.x), forKey: "worldX")
          $0.encode(Double(o.y), forKey: "worldY")
          $0.encode(0.75, forKey: "worldZoom")
          $0.encode(first as NSString, forKey: "board")
        }, d.window.frame))
        for wc in all() { wc.close() }
      }),
      (0.5, {
        check(lib.documents.isEmpty, "\(lib.documents.count) boards are open with no window")
        known = states.map { back($0.0, $0.1) }
      }),
      (1, {
        check(all().count == 3 && lib.documents.count == 1, "\(all().count) windows on \(lib.documents.count) boards came back")
        check(known.allSatisfy { $0.boardID == first }, "a window came back on another board")
        check(known[0].listShown && !known[1].listShown, "the lists came back \(known.map(\.listShown))")
        at("brought back", known[0], mine)
        at("brought back", known[1], its)
        let o = known[2].canvas.showing.origin, was = known[0].canvas.showing.origin
        check(near(o.x - was.x, o.y - was.y, known[2]) && known[2].scrollView.magnification == 0.75, "from the build before, brought back at \(o), not \(was)")
        for wc in known.dropFirst() { wc.close() }
        known = [known[0]]
        elsewhere(lib.spaces.local, first) { store.deleteBoard(first) }
        check(known[0].boardID == nil && known[0].window!.isVisible, "the last window did not stay without its board")
        BoardsDriver(Driver(known[0])).click(other, times: 2)
      }),
      (1, {
        check(all().count == 1 && known[0].boardID == other, "a double-click in a window without a board left \(all().count) windows, the first on \(known[0].boardID ?? "none")")
        finish(name, nil)
      }),
    ]
    func next(_ i: Int) {
      d.later(steps[i].0) { MainActor.assumeIsolated { steps[i].1(); if i + 1 < steps.count { next(i + 1) } } }
    }
    next(0)
  }

  /// `change` to `board` in `group`'s store, told of as another device's.
  @MainActor private static func elsewhere(_ group: Spaces.Group, _ board: String, _ change: () -> Void) {
    let told = group.store.onChange
    group.store.onChange = nil
    change()
    group.store.onChange = told
    Library.shared.changed(group, [board], remote: true)
  }

  /// A server that answers no request until `release`, which fails them all; from `answers` on it takes and has nothing.
  private final class HeldServer: URLProtocol {
    static var answers = false
    /// The relay it names in its answers.
    static var relay: String?
    private static var held: [HeldServer] = []

    @MainActor static func space() -> Spaces.Group {
      URLProtocol.registerClass(self)
      return Library.shared.spaces.newSpace(server: "https://held.invalid/sync.php", name: "Held")
    }

    /// Whether any request was waiting.
    static func release() -> Bool {
      defer { held = [] }
      for h in held { h.client?.urlProtocol(h, didFailWithError: URLError(.timedOut)) }
      return !held.isEmpty
    }

    override class func canInit(with request: URLRequest) -> Bool { request.url?.host == "held.invalid" }
    override class func canonicalRequest(for request: URLRequest) -> URLRequest { request }
    override func startLoading() {
      DispatchQueue.main.async {
        guard Self.answers else { return Self.held.append(self) }
        let ok = HTTPURLResponse(url: self.request.url!, statusCode: 200, httpVersion: nil, headerFields: nil)!
        self.client?.urlProtocol(self, didReceive: ok, cacheStoragePolicy: .notAllowed)
        self.client?.urlProtocol(self, didLoad: Data(#"{"accepted": [], "refused": [], "records": [], "cursor": 0, "epoch": "e"\#(Self.relay.map { #", "relay": "\#($0)""# } ?? "")}"#.utf8))
        self.client?.urlProtocolDidFinishLoading(self)
      }
    }
    override func stopLoading() {}
  }

  /// What someone else added while the app was closed is marked on the board, as large at any zoom, counted in the list
  /// and led to by the button at the board's foot; a card is seen after a second in view with its tag, in the window
  /// with the keys, and is new in no other window then, but stays marked there until one selects it or leaves the app. One
  /// that comes to a window without the keys is marked still once seen there. A card whose front or back someone else wrote over says so
  /// once they let go of it, each side until it was seen, the back until the card is turned; one changed again is news again.
  /// A new one they write on still is new until it was seen after that. A front changed under a back is seen once it was up.
  @MainActor fileprivate static func newCards(_ d: Driver) {
    let name = "new-cards"
    skipUnlessVisible(name, d)
    // a locked screen has no key window
    var key: NSWindow? = d.window
    let method = class_getInstanceMethod(NSWindow.self, #selector(getter: NSWindow.isKeyWindow))!
    method_setImplementation(method, imp_implementationWithBlock({ $0 === key } as @convention(block) (AnyObject) -> Bool))
    let space = HeldServer.space(), store = space.store, near = newID(), far = newID(), last = newID(), came = newID(), front = newID(), rear = newID(), begun = newID()
    let id = store.createBoard(title: "Shared", contents: Board(cards: [Card(id: newID(), x: 0, y: 0, text: "Here before")]))
    let other = store.createBoard(title: "Other")
    func add(_ card: String, _ x: Double, _ y: Double, to board: String) -> Incoming {
      var r = Records.card(Card(id: card, x: x, y: y, text: "By Ida"), board: board, order: "a5")
      r.fields["by"] = .string("Ida")
      return Incoming(id: card, version: 1, record: r)
    }
    /// `card`, long here, as Ida has it now.
    func wrote(_ card: String, version: Int, text: String, notes: String) -> Incoming {
      var r = add(card, card == rear ? 280 : 0, card == begun ? 3120 : 3000, to: id).record
      for (k, v) in ["text": text, "notes": notes, "textBy": "Ida", "notesBy": "Ida"] { r.fields[k] = .string(v) }
      return Incoming(id: card, version: version, record: r)
    }
    store.merge([wrote(front, version: 1, text: "Dinner on Thursday", notes: ""), wrote(rear, version: 1, text: "Which day suits the electrician?", notes: "")])
    store.seen([front, rear])
    store.merge([add(near, 0, 240, to: id), add(far, 6000, 0, to: id), add(last, 12000, 0, to: id), add(newID(), 0, 0, to: other)])
    Library.shared.places[id] = Place(x: 120, y: 120, zoom: 1)
    guard let first = Library.shared.open(id), let second = Library.shared.open(id, in: nil) else { finish(name, "the board does not open") }
    key = first.window
    let a = Driver(first), b = Driver(second)
    func button(_ d: Driver) -> NewCardsButton { d.wc.board!.unseen.button }
    func check(_ what: String, _ d: Driver, marked: Set<String>, changed: [String: String] = [:], button says: String?, row: String?) {
      let tags = Dictionary(uniqueKeysWithValues: marked.map { ($0, "New") }).merging(changed) { $1 }, marks = d.canvas.tags
      if marks != tags { finish(name, "\(what): cards are marked \(marks.values.sorted()), not \(tags.values.sorted())") }
      let b = button(d), shown = b.alphaValue > 0.5 && !b.isHidden ? b.title : nil
      if shown != says { finish(name, "\(what): the button says \(shown ?? "nothing"), not \(says ?? "nothing")") }
      if store.news(on: id) != row { finish(name, "\(what): the list says \(store.news(on: id) ?? "nothing"), not \(row ?? "nothing")") }
    }
    func dotted(_ wc: BoardWindowController) -> Bool {
      guard #available(macOS 26, *) else { return !wc.listShown }
      return wc.window?.toolbar?.items.first { $0.itemIdentifier == .toggleSidebar }?.badge != nil
    }
    /// How large the mark of `card` is on the screen.
    func tag(_ d: Driver, _ card: String) -> CGSize? {
      guard let l = d.canvas.cardLayers[card]?.sublayers?.first(where: { $0 is CATextLayer }) else { return nil }
      return CGSize(width: l.frame.width * d.canvas.zoom, height: l.frame.height * d.canvas.zoom)
    }
    var size = CGSize.zero
    let steps: [(Double, @MainActor () -> Void)] = [
      (0.6, {
        check("just opened", a, marked: [near, far, last], button: "2 new", row: "3 new")
        let says = (a.canvas.accessibilityChildren() ?? []).compactMap { ($0 as? NSAccessibilityElement)?.accessibilityLabel() }
        if says.filter({ $0 == "New, By Ida" }).count != 3 { finish(name, "VoiceOver hears \(says)") }
        if !dotted(first) { finish(name, "the list closed, no dot says that another board has something new") }
        first.listShown = true
        if dotted(first) == true, #available(macOS 26, *) { finish(name, "the dot stays with the list open") }
        guard let t = tag(a, near) else { finish(name, "no mark on the card in view") }
        size = t
        shot(a, "opened")
        // the other window has another part of the board in view
        second.place(origin: NSPoint(x: 5800, y: -200), zoom: 1)
      }),
      (1.2, {
        check("after a second", a, marked: [near, far, last], button: "2 new", row: "2 new")
        check("the other window, without the keys", b, marked: [far, last], button: "1 new", row: "2 new")
        key = second.window
        NotificationCenter.default.post(name: NSWindow.didBecomeKeyNotification, object: second.window)
        // the visits are caught up with what was there once a sync has ended
        HeldServer.answers = true
        Library.shared.spaces.retryAll(changed: true)
      }),
      (1.6, {
        check("the other window, with the keys", b, marked: [far, last], button: "1 new", row: "1 new")
        check("what was seen in the other window", a, marked: [near, last], button: "1 new", row: "1 new")
        if space.engine.lastSynced == nil { finish(name, "no sync has ended") }
        // in the middle of what first showed, so in view with its tag in a smaller window too, and with the list open
        store.merge([add(came, 0, 120, to: id)])
        Library.shared.changed(space, [id], remote: true)
      }),
      (0.5, {
        check("a card for the window without the keys", a, marked: [near, last, came], button: "1 new", row: "2 new")
        key = first.window
        NotificationCenter.default.post(name: NSWindow.didBecomeKeyNotification, object: first.window)
      }),
      (1.6, {
        check("seen on going to the window", a, marked: [near, last, came], button: "1 new", row: "1 new")
        a.canvas.selection = [came]
        a.canvas.selection = []
        a.wc.board?.place(origin: NSPoint(x: -200, y: -200), zoom: 0.6)
        a.canvas.layoutCards()
        let t = tag(a, near) ?? .zero
        if abs(t.width - size.width) > 0.5 || abs(t.height - size.height) > 0.5 { finish(name, "the mark is \(t) at 60 %, \(size) at 100 %") }
        a.canvas.presence.taken = [near: Person(device: "AA", name: "Ida")]
      }),
      (0.3, {
        shot(a, "held")
        a.canvas.presence.taken = [:]
        a.canvas.beginEdit(near)
      }),
      (0.5, {
        check("writing", a, marked: [near, last], button: nil, row: "1 new")
        a.canvas.endEditing()
        a.canvas.selection = [near]
      }),
      (0.5, {
        check("the marked card selected", a, marked: [last], button: nil, row: "1 new")
        a.canvas.selection = []
        a.wc.board?.find(.showFindInterface)
      }),
      (0.5, {
        check("finding", a, marked: [last], button: nil, row: "1 new")
        a.wc.board?.find(.hideFindInterface)
      }),
      (0.5, {
        check("Find closed", a, marked: [last], button: "1 new", row: "1 new")
        a.window.makeFirstResponder(a.canvas)
        button(a).performClick(nil)
      }),
      (3, {
        check("led to the last", a, marked: [last], button: nil, row: nil)
        let c = a.canvas.doc(a.canvas.frontRect(a.board.card(last)!)), v = a.canvas.showing
        if abs(c.midX - v.midX) > 2 || abs(c.midY - v.midY) > 2 { finish(name, "the button led to \(v), the card is at \(c)") }
        if a.window.firstResponder !== a.canvas { finish(name, "the button took the keyboard") }
        NotificationCenter.default.post(name: NSApplication.didResignActiveNotification, object: NSApp)
        check("out of the app", a, marked: [], button: nil, row: nil)
        a.canvas.presence.taken = [rear: Person(device: "AA", name: "Ida")]
        store.merge([wrote(front, version: 2, text: "Dinner on Friday", notes: ""), wrote(rear, version: 2, text: "Which day suits the electrician? ", notes: "Tuesday, after ten")])
        Library.shared.changed(space, [id], remote: true)
      }),
      (0.5, {
        check("one card changed, one they have still", a, marked: [], changed: [front: "Changed"], button: "1 new", row: "2 new")
        a.canvas.presence.taken = [:]
      }),
      (0.5, {
        check("both changed", a, marked: [], changed: [front: "Changed", rear: "Back changed"], button: "2 new", row: "2 new")
        let says = (a.canvas.accessibilityChildren() ?? []).compactMap { ($0 as? NSAccessibilityElement)?.accessibilityLabel() }
        for s in ["Changed, Dinner on Friday", "Back changed, Which day suits the electrician? "] where !says.contains(s) { finish(name, "VoiceOver hears \(says)") }
        // two thirds of the one at the right edge, but not its tag
        a.wc.board?.place(origin: NSPoint(x: 160 - a.canvas.visibleRect.width * a.canvas.zoom, y: 2900), zoom: 1)
      }),
      (1.6, {
        check("a front in view without its tag", a, marked: [], changed: [front: "Changed", rear: "Back changed"], button: "2 new", row: "2 new")
        // far enough left for the tag of the back too, which is twice as wide
        a.wc.board?.place(origin: NSPoint(x: -8, y: 2900), zoom: 1)
      }),
      (1.6, {
        check("the fronts seen", a, marked: [], changed: [front: "Changed", rear: "Back changed"], button: nil, row: "1 new")
        shot(a, "changed")
        store.merge([wrote(front, version: 3, text: "Dinner on Saturday", notes: "")])
        Library.shared.changed(space, [id], remote: true)
        check("changed again", a, marked: [], changed: [front: "Changed", rear: "Back changed"], button: nil, row: "2 new")
      }),
      (1.6, {
        // watched come, it loses its mark as a new card does
        check("the second change seen", a, marked: [], changed: [rear: "Back changed"], button: nil, row: "1 new")
        a.canvas.selection = [rear]
        a.canvas.selection = []
        check("selected with its front up", a, marked: [], changed: [rear: "Back changed"], button: nil, row: "1 new")
        a.canvas.turn(rear)
        check("just turned", a, marked: [], changed: [rear: "Changed"], button: nil, row: "1 new")
      }),
      (0.6, { shot(a, "turned") }),
      (1.2, {
        check("the back seen", a, marked: [], button: nil, row: nil)
        a.canvas.turn(nil)
      }),
      (0.6, {
        check("turned back", a, marked: [], button: nil, row: nil)
        // one still being written on, long in view
        a.canvas.presence.taken = [begun: Person(device: "AA", name: "Ida")]
        store.merge([wrote(begun, version: 1, text: "Elec", notes: "")])
        Library.shared.changed(space, [begun], remote: true)
      }),
      (1.6, {
        check("a new card they write on", a, marked: [begun], button: nil, row: "1 new")
        store.merge([wrote(begun, version: 2, text: "Electrician", notes: "")])
        Library.shared.changed(space, [begun], remote: true)
        check("their next words", a, marked: [begun], button: nil, row: "1 new")
        a.canvas.presence.taken = [:]
      }),
      (0.8, { check("let go of just now", a, marked: [begun], button: nil, row: "1 new") }),
      (0.8, {
        check("let go of over a second ago", a, marked: [], button: nil, row: nil)
        a.canvas.selection = [front]
        a.canvas.turn(front)
        store.merge([wrote(front, version: 4, text: "Dinner on Monday", notes: "")])
        Library.shared.changed(space, [id], remote: true)
      }),
      (1.6, {
        check("the front changed, its back up", a, marked: [], changed: [front: "Changed"], button: nil, row: "1 new")
        // the other card, where the back doesn't cover it
        a.click(NSPoint(x: 505, y: 3012))
        if a.canvas.turned != nil || a.canvas.selection != [rear] { finish(name, "the click on the other card selected \(a.canvas.selection)") }
        check("another card clicked", a, marked: [], changed: [front: "Changed"], button: nil, row: "1 new")
      }),
      (0.8, { check("its front up just now", a, marked: [], changed: [front: "Changed"], button: nil, row: "1 new") }),
      (0.8, {
        check("its front up over a second", a, marked: [], button: nil, row: nil)
        a.canvas.selection = [front]
        key = nil
        store.merge([wrote(front, version: 5, text: "Dinner on Sunday", notes: "")])
        Library.shared.changed(space, [id], remote: true)
      }),
      (1.6, {
        check("a card left selected, no one there", a, marked: [], changed: [front: "Changed"], button: nil, row: "1 new")
        finish(name, nil)
      }),
    ]
    func next(_ i: Int) {
      d.later(steps[i].0) { MainActor.assumeIsolated { steps[i].1(); if i + 1 < steps.count { next(i + 1) } } }
    }
    next(0)
  }

  /// View's Show Next New Card leads where the button does, also while one writes and the button is away: to each once,
  /// at any pace, and dim with none out of view. Chosen as soon as the board looks still, it leads on by itself, once, but
  /// not if one selects something meanwhile.
  @MainActor fileprivate static func nextNew(_ d: Driver) {
    let name = "next-new"
    skipUnlessVisible(name, d)
    guard let item = NSApp.mainMenu!.item(withTitle: "View")!.submenu!.item(withTitle: "Show Next New Card") else { finish(name, "View has no Show Next New Card") }
    let store = HeldServer.space().store, here = newID(), far = newID(), second = newID(), third = newID(), fourth = newID(), last = newID()
    let id = store.createBoard(title: "Shared", contents: Board(cards: [Card(id: here, x: 0, y: 0, text: "Here before")]))
    store.merge([(far, 6000.0), (second, 12000), (third, 18000), (fourth, 24000), (last, 30000)].map { card, x in
      var r = Records.card(Card(id: card, x: x, y: 0, text: "By Ida"), board: id, order: "a5")
      r.fields["by"] = .string("Ida")
      return Incoming(id: card, version: 1, record: r)
    })
    Library.shared.places[id] = Place(x: 120, y: 120, zoom: 1)
    if d.wc.validateMenuItem(item) { finish(name, "on where nothing is new") }
    guard let wc = Library.shared.open(id, in: nil) else { finish(name, "the board does not open") }
    let a = Driver(wc)
    func check(_ what: String, on: Bool, at card: String? = nil) {
      if wc.validateMenuItem(item) != on { finish(name, "\(what): the command is \(on ? "off" : "on")") }
      guard let card else { return }
      let c = a.canvas.doc(a.canvas.frontRect(a.board.card(card)!)), v = a.canvas.showing
      if abs(c.midX - v.midX) > 2 || abs(c.midY - v.midY) > 2 { finish(name, "\(what): it led to \(v), the card is at \(c)") }
      if a.canvas.writing || a.window.firstResponder !== a.canvas { finish(name, "\(what): the keyboard is with \(String(describing: a.window.firstResponder))") }
    }
    func choose() { _ = a.window.firstResponder?.tryToPerform(item.action!, with: item) }
    /// Chooses it, and does `then` once the view is within a point of `card` and no double click's time any more.
    func chooseAndSee(_ card: String, _ then: @escaping @MainActor () -> Void) {
      choose()
      let t0 = systemUptime(), c = a.canvas.doc(a.canvas.frontRect(a.board.card(card)!))
      @MainActor func look() {
        let v = a.canvas.showing, t = systemUptime() - t0
        if t > 3000 { finish(name, "it does not lead to \(c), but to \(v)") }
        if hypot(c.midX - v.midX, c.midY - v.midY) < 0.9, t > NSEvent.doubleClickInterval * 1000 { return then() }
        d.later(0.01) { MainActor.assumeIsolated { look() } }
      }
      look()
    }
    /// Every 0.3 s, into the glides and out of them, until it is off.
    @MainActor func again(_ i: Int) {
      if i == 40 { finish(name, "chosen every 0.3 s, the command is on still, \(store.news(on: id) ?? "nothing") in the list") }
      if wc.validateMenuItem(item) {
        choose()
        return d.later(0.3) { MainActor.assumeIsolated { again(i + 1) } }
      }
      d.later(3) { MainActor.assumeIsolated {
        check("led to the last", on: false, at: last)
        if let left = store.news(on: id) { finish(name, "led to the last, the list says \(left)") }
        finish(name, nil)
      } }
    }
    d.later(0.6) { MainActor.assumeIsolated {
      check("just opened", on: true)
      a.canvas.beginEdit(here)
      check("writing", on: true)
      // the second before one can have seen a card
      choose()
      choose()
      d.later(3) { MainActor.assumeIsolated {
        check("led from the writing", on: true, at: far)
        chooseAndSee(second) {
          choose()
          choose()
          d.later(2.5) { MainActor.assumeIsolated {
            check("chosen twice as the board looked still", on: true, at: third)
            chooseAndSee(fourth) {
              // without a glide it is at rest by now, and leads on at once
              if Spring.reduced { return again(0) }
              choose()
              a.canvas.selection = [fourth]
              d.later(1.5) { MainActor.assumeIsolated {
                check("a card selected after it was chosen", on: true, at: fourth)
                a.canvas.selection = []
                again(0)
              } }
            }
          } }
        }
      } }
    } }
  }

  /// A board opened where it was left goes to its cards when they turn out, with its first sync, to have been moved
  /// away; but once its person has touched it, no sync moves the view. One opened empty goes to the first thing that
  /// comes, once.
  @MainActor fileprivate static func firstSync(_ d: Driver) {
    let name = "first-sync"
    func menu(_ d: Driver) {
      let m = NSMenu()
      m.addItem(withTitle: "Nothing", action: #selector(NSObject.isProxy), keyEquivalent: "").target = d.canvas
      m.performActionForItem(at: 0)
    }
    // under no card and, on CI's 768 pt screen, above the scroller: at y 300 an empty board's press took its knob and hung
    let bare = NSPoint(x: 120, y: 150)
    let touches: [(what: String, touch: ((Driver) -> Void)?)] = [
      ("untouched", nil),
      ("scrolled", { d in
        d.window.sendEvent(NSEvent(cgEvent: CGEvent(scrollWheelEvent2Source: nil, units: .pixel, wheelCount: 2, wheel1: 5, wheel2: 0, wheel3: 0)!)!)
      }),
      ("pinched", { d in for phase: Int64 in [1, 4] { d.window.sendEvent(magnifyEvent(phase, 0, at: d.point(bare), in: d.window)) } }),
      ("clicked", { d in d.click(bare) }),
      ("a key pressed", { d in d.key("\u{1b}", code: 53) }),
      ("a menu command", menu),
      ("edited by no event", { d in d.model.perform("Colour") { $0.cards[0].color = 3 } }),
    ]
    /// A board of cards at each of `xs`, left with the first in sight, opened and at rest before its first sync is done.
    func opened(_ what: String, _ xs: [Double], then: @escaping @MainActor (Driver, Spaces.Group, String) -> Void) {
      let space = HeldServer.space()
      let id = space.store.createBoard(title: what, contents: Board(cards: xs.map { Card(id: newID(), x: $0, y: 0, text: what) }))
      Library.shared.places[id] = Place(x: 120, y: 24, zoom: 1)
      guard let wc = Library.shared.open(id) else { finish(name, "the board does not open") }
      d.later(0.4) { MainActor.assumeIsolated { then(Driver(wc), space, id) } }
    }
    /// Lets the first sync end, and says whether a card is in sight then.
    func synced(_ what: String, _ o: Driver, _ space: Spaces.Group, then: @escaping @MainActor (Bool) -> Void) {
      if !HeldServer.release() { finish(name, "\(what): no sync was waiting") }
      d.later(0.4) {
        MainActor.assumeIsolated {
          let seen = o.board.cards.contains { o.canvas.showing.intersects(o.canvas.doc(o.canvas.frontRect($0))) }
          Library.shared.leave(space)
          then(seen)
        }
      }
    }
    func deleted() {
      opened("deleted", [0, 9000]) { o, space, _ in
        o.click(NSPoint(x: 120, y: 24))
        o.key("\u{7f}", code: 51)
        if o.board.cards.count != 1 { finish(name, "deleted: \(o.board.cards.count) cards left") }
        synced("deleted", o, space) {
          if $0 { finish(name, "the cards in sight deleted, the view went to the one left") }
          empty(0)
        }
      }
    }
    func empty(_ i: Int) {
      let cases = ["empty", "empty, clicked", "empty, the first in sight", "empty, reopened"]
      guard i < cases.count else { finish(name, nil) }
      let what = cases[i]
      opened(what, []) { o, space, id in
        /// The view before and after the last card added, for a failure to say.
        var went = ""
        /// Someone else puts a card at `x` in place of any there; says whether the view moved, and whether it shows the card.
        @MainActor func add(_ x: Double, _ o: Driver) -> (moved: Bool, seen: Bool) {
          let card = Card(id: newID(), x: x, y: 0, text: what), was = o.canvas.showing
          var changes: [String: Change] = [card.id: .fields(Records.card(card, board: id, order: "a\(i)").fields)]
          for old in o.board.cards { changes[old.id] = .deleted("card") }
          elsewhere(space, id) { space.store.apply(changes) }
          let now = o.canvas.showing
          // by a point or more: an empty board is fitted about the origin, on half a point in a view of odd size, and
          // AppKit puts it on a whole pixel at its next layout, on a display of one pixel a point as CI's
          let moved = [now.minX - was.minX, now.minY - was.minY, now.width - was.width, now.height - was.height].contains { abs($0) >= 1 }
          went = "from \(was) to \(now)"
          return (moved, now.intersects(o.canvas.doc(o.canvas.frontRect(card))))
        }
        @MainActor func look(_ o: Driver) {
          switch i {
          case 1: if add(90_000, o).moved { finish(name, "\(what): the view moved, \(went)") }
          case 2:
            if add(0, o) != (false, true) { finish(name, "\(what): the view moved, or lost it, \(went)") }
            if add(90_000, o).moved { finish(name, "\(what): a second card moved the view, \(went)") }
          default:
            if !add(90_000, o).seen { finish(name, "\(what): the first card is out of sight") }
            if add(-90_000, o).moved { finish(name, "\(what): a second card moved the view, \(went)") }
          }
          Library.shared.leave(space)
          empty(i + 1)
        }
        // the first sync brings nothing, and ends no wait
        if !HeldServer.release() { finish(name, "\(what): no sync was waiting") }
        if i == 1 { o.click(bare) }
        d.later(0.4) {
          MainActor.assumeIsolated {
            if i != 3 { return look(o) }
            o.wc.close()
            guard let wc = Library.shared.open(id) else { finish(name, "\(what): the board does not open again") }
            d.later(0.4) { MainActor.assumeIsolated { look(Driver(wc)) } }
          }
        }
      }
    }
    func next(_ i: Int) {
      guard i < touches.count else { return deleted() }
      let (what, touch) = touches[i]
      opened(what, [0]) { o, space, id in
        touch?(o)
        guard let card = o.board.cards.first?.id else { finish(name, "\(what): no card") }
        elsewhere(space, id) { space.store.apply([card: .fields(["pos": .array([.number(90_000), .number(0)])])]) }
        synced(what, o, space) { seen in
          if seen != (touch == nil) { finish(name, "\(what), its card moved elsewhere: \(seen ? "the view went to it" : "opened out of its sight")") }
          next(i + 1)
        }
      }
    }
    next(0)
  }
}

extension SelfTest {
  /// ⌘F finds text on a card's back and turns the card over; the find bar also searches lane titles. The field opens on
  /// card b's text, from the find pasteboard, and Return comes in the typing's turn, which once found card b (#355).
  fileprivate static func findBack(_ d: Driver) {
    let name = "find-back"
    let pasteboard = NSPasteboard(name: .find), kept = pasteboard.string(forType: .string)
    func done(_ failure: String?) -> Never {
      pasteboard.clearContents()
      if let kept { pasteboard.setString(kept, forType: .string) }
      finish(name, failure)
    }
    pasteboard.clearContents()
    pasteboard.setString("Plain", forType: .string)
    d.click(NSPoint(x: 0, y: 600))
    d.key("f", code: 3, mods: .command)
    d.later(0.5) {
      guard d.window.firstResponder is NSTextView, d.canvas.editing == nil else { done("⌘F did not focus a find field") }
      d.type("needle")
      let field = (d.window.firstResponder as? NSTextView)?.string ?? "none"
      let asked = ProcessInfo.processInfo.systemUptime * 1000
      d.key("\r", code: 36)
      // each turn's time after Return, on the flight's clock
      func turns() -> String {
        let all = MainActor.assumeIsolated { d.canvas.core.flight.recording() }.entries.filter { $0.what == "turn" }.map { e -> String in
          if case .string(let to)? = e.data?["to"] { return "\(to) after \(Int(e.t - asked)) ms" }
          return "nil after \(Int(e.t - asked)) ms"
        }
        return all.isEmpty ? "no turn" : "turned " + all.joined(separator: ", ")
      }
      let sight = "the window \(d.window.occlusionState.contains(.visible) ? "in" : "out of") sight, \(d.window.isKeyWindow ? "key" : "not key")"
      d.later(0.5) {
        if d.canvas.turned == "a" { done(nil) }
        let looked = Int(ProcessInfo.processInfo.systemUptime * 1000 - asked), first = turns()
        // late, or never
        d.later(3) {
          done("the match on the back did not turn card a (\(first)) \(looked) ms after Return, the find field holding \"\(field)\", \(sight); 3 s on, \(turns())")
        }
      }
    }
  }
}

extension SelfTest {
  /// Return in Find stays in its field after a board's rename in the list, however that ended: a second Return went to the
  /// list and opened the name, for what was typed next.
  @MainActor fileprivate static func findRenamed(_ d: Driver) {
    let name = "find-renamed"
    let pasteboard = NSPasteboard(name: .find), kept = pasteboard.string(forType: .string)
    func done(_ failure: String?) -> Never {
      pasteboard.clearContents()
      if let kept { pasteboard.setString(kept, forType: .string) }
      finish(name, failure)
    }
    let list = BoardsDriver(d)
    func finding() -> Bool {
      guard let editor = d.window.firstResponder as? NSTextView, let bar = d.wc.scrollView.findBarView else { return false }
      return (editor.delegate as? NSView)?.isDescendant(of: bar) == true
    }
    let ways: [(String, () -> Void)] = [
      ("Esc", { list.stroke("\u{1b}", 53) }), ("Return", { list.stroke("\r", 36) }), ("Tab", { list.stroke("\t", 48) }),
      ("a click on the board", {}),
    ]
    var steps: [@MainActor () -> Void] = []
    for (way, end) in ways {
      steps += [
        {
          d.window.makeFirstResponder(list.outline)
          list.outline.selectRowIndexes([list.row(d.wc.boardID!)], byExtendingSelection: false)
          list.stroke("\r", 36)
        },
        {
          if !list.editing() { done("Return in the list opened no name, before \(way)") }
          end()
        },
        {
          d.click(d.canvas.visibleWorldCentre)
          d.key("f", code: 3, mods: .command)
        },
        {
          if !finding() { done("⌘F did not focus a find field after \(way)") }
          d.type("needle")
        },
        { list.stroke("\r", 36) },
        {
          if !finding() { done("a rename ended by \(way): Return in Find gave the keyboard to \(d.window.firstResponder.map { "\(type(of: $0))" } ?? "nothing")") }
          list.stroke("\u{1b}", 53)
        },
      ]
    }
    steps.append { done(nil) }
    func next() {
      let step = steps.removeFirst()
      d.later { MainActor.assumeIsolated { step(); next() } }
    }
    next()
  }
}

extension SelfTest {
  /// The board has the keyboard once Find closes, by Esc or Done, wherever the keyboard was.
  fileprivate static func findKeys(_ d: Driver) {
    let name = "find-keys"
    // typing in the find field writes it
    let pasteboard = NSPasteboard(name: .find), kept = pasteboard.string(forType: .string)
    func done(_ failure: String?) -> Never {
      pasteboard.clearContents()
      if let kept { pasteboard.setString(kept, forType: .string) }
      finish(name, failure)
    }
    func views(_ v: NSView) -> [NSView] { [v] + v.subviews.flatMap(views) }
    func buttons() -> [NSButton] { d.wc.scrollView.findBarView.map(views)?.compactMap { $0 as? NSButton } ?? [] }
    func close(_ how: String) {
      if how.hasPrefix("Esc") { return d.key("\u{1b}", code: 53) }
      guard let button = buttons().first(where: { $0.title == "Done" }) else { done("no Done among \(buttons().map(\.title))") }
      button.performClick(nil)
    }
    var ways = ["Esc", "Esc after a search", "Done", "Done after a click on the board", "Done while a card is written"]
    func next() {
      guard !ways.isEmpty else { done(nil) }
      let how = ways.removeFirst()
      d.click(NSPoint(x: 120, y: 120))
      d.key("f", code: 3, mods: .command)
      d.later(0.5) {
        guard d.window.firstResponder is NSTextView else { done("\(how): ⌘F did not focus a find field") }
        if how.hasSuffix("search") { d.type("needle") }
        if how.hasSuffix("board") { d.click(NSPoint(x: 120, y: 120)) }
        if how.hasSuffix("written") { d.doubleClick(NSPoint(x: 120, y: 120)) }
        d.later(0.5) {
          close(how)
          d.later(0.5) {
            if d.wc.scrollView.isFindBarVisible { done("\(how) left Find open") }
            let has = d.window.firstResponder
            if has !== d.canvas { done("\(how): the keyboard is with \(has.map { "\(type(of: $0))" } ?? "nothing"), not the board") }
            // the card under the pointer or the selected one, over or back
            let turned = d.canvas.turned
            d.key(" ", code: 49)
            if d.canvas.turned == turned { done("\(how): Space turned no card") }
            d.canvas.turn(nil)
            next()
          }
        }
      }
    }
    next()
  }

  /// A board's window closed after Find, ended by Esc or Done or still open, goes with its controller, canvas and finder,
  /// and the app lives on, with another board open; opened again, it is searched again (#657: the finder outlived its client).
  @MainActor fileprivate static func findClosed(_ d: Driver) {
    let name = "find-closed"
    let pasteboard = NSPasteboard(name: .find), kept = pasteboard.string(forType: .string)
    func done(_ failure: String?) -> Never {
      pasteboard.clearContents()
      if let kept { pasteboard.setString(kept, forType: .string) }
      finish(name, failure)
    }
    let id = Library.shared.spaces.local.store.createBoard(title: "Searched", contents: d.board)
    let ways: [(what: String, end: @MainActor (Driver) -> Void)] = [
      ("Esc", { $0.key("\u{1b}", code: 53) }),
      ("Done", { o in
        func button(_ v: NSView) -> NSButton? { (v as? NSButton).flatMap { $0.title == "Done" ? $0 : nil } ?? v.subviews.lazy.compactMap(button).first }
        guard let b = o.wc.scrollView.findBarView.flatMap(button) else { done("no Done in the find bar") }
        b.performClick(nil)
      }),
      ("the find bar open", { _ in }),
    ]
    func next(_ i: Int) {
      guard i < ways.count else { done(nil) }
      let (what, end) = ways[i]
      var o: Driver? = Library.shared.open(id).map(Driver.init)
      weak var wc = o?.wc
      weak var canvas = o?.canvas
      weak var window = o?.window
      weak var finder = o?.wc.finder
      weak var client = o?.wc.finder.boardClient
      // AppKit lets go of what it autoreleased between two events only at the next one, which an idle Mac may not send for long
      @MainActor func gone(by deadline: TimeInterval) {
        let left = [("controller", wc != nil), ("canvas", canvas != nil), ("window", window != nil),
                    ("finder", finder != nil), ("finder's client", client != nil)].filter(\.1).map(\.0)
        if left.isEmpty { return next(i + 1) }
        if ProcessInfo.processInfo.systemUptime > deadline { done("\(what): the closed board's \(left.joined(separator: ", ")) stayed, 10 s and many events on") }
        NSApp.postEvent(NSEvent.otherEvent(with: .applicationDefined, location: .zero, modifierFlags: [], timestamp: 0,
          windowNumber: 0, context: nil, subtype: 0, data1: 0, data2: 0)!, atStart: false)
        d.later(0.1) { MainActor.assumeIsolated { gone(by: deadline) } }
      }
      let steps: [@MainActor () -> Void] = [
        { o!.key("f", code: 3, mods: .command) },
        {
          if !(o!.window.firstResponder is NSTextView) { done("\(what): ⌘F did not focus a find field") }
          (o!.window.firstResponder as? NSTextView)?.selectAll(nil)
          o!.type("needle")
        },
        { end(o!) },
        {
          if o!.wc.scrollView.isFindBarVisible != (i == 2) { done("\(what): the find bar is \(i == 2 ? "gone" : "still there")") }
          // as ⌘W does on its way through the menus; with its bar gone, AppKit's shared finder then points to the board's
          let item = NSMenuItem()
          item.action = #selector(NSResponder.performTextFinderAction(_:))
          item.tag = NSTextFinder.Action.nextMatch.rawValue
          _ = o!.wc.validateMenuItem(item)
          o = nil
        },
        // a pool of its own, with nothing left in it that holds the controller past its window, as after a ⌘W; a card still
        // turning over held the canvas for good
        { autoreleasepool { canvas?.turn(canvas?.turned == nil ? "a" : nil); window?.performClose(nil) } },
        { gone(by: ProcessInfo.processInfo.systemUptime + 10) },
      ]
      func step(_ k: Int) {
        guard k < steps.count else { return }
        d.later(1.2) { MainActor.assumeIsolated { steps[k](); step(k + 1) } }
      }
      step(0)
    }
    next(0)
  }
}

extension SelfTest {
  /// ⌘Z and ⇧⌘Z in the Find field take back and bring back its typing, and never the board's steps (#709). ⌘F, ⌘G and
  /// ⇧⌘G work while a card or a lane's name is written (#712).
  @MainActor fileprivate static func findUndo(_ d: Driver) {
    let name = "find-undo"
    let pasteboard = NSPasteboard(name: .find), kept = pasteboard.string(forType: .string)
    func done(_ failure: String?) -> Never {
      pasteboard.clearContents()
      if let kept { pasteboard.setString(kept, forType: .string) }
      finish(name, failure)
    }
    pasteboard.clearContents()
    func key(_ way: String) {
      let (chars, code): (String, UInt16) = way.hasSuffix("F") ? ("f", 3) : way.hasSuffix("G") ? ("g", 5) : ("z", 6)
      d.key(chars, code: code, mods: way.hasPrefix("⇧") ? [.command, .shift] : .command)
    }
    func names() -> [String] { d.board.lanes.map(\.title) + d.board.cards.map(\.text) }
    func ground() { d.click(d.canvas.visibleWorldCentre) }
    var board: [String] = []
    var steps: [@MainActor () -> Void] = []
    /// What the find field holds, whether Undo and Redo are enabled, the hits, and the board, which stays as it was.
    func check(_ what: String, _ text: String, undo: Bool, redo: Bool, hits: Int) {
      guard let field = d.window.firstResponder as? NSTextView, field.isFieldEditor, d.wc.scrollView.isFindBarVisible else { done("\(what): Find has not the keyboard") }
      if field.string != text { done("\(what): “\(field.string)” is typed, not “\(text)”") }
      let can = [d.enabled("z", mods: .command), d.enabled("z", mods: [.command, .shift])]
      if can != [undo, redo] { done("\(what): Undo and Redo are enabled \(can), want \([undo, redo])") }
      let found = d.wc.finder.incrementalMatchRanges.count
      if found != hits { done("\(what): \(found) hits, not \(hits)") }
      if names() != board { done("\(what): the board has \(names()), want \(board)") }
    }
    func nothing(_ what: String, _ text: String, hits: Int) {
      func look(_ after: String) { check(what + after, text, undo: false, redo: false, hits: hits) }
      steps.append { look(""); key("⌘Z") }
      steps.append { look(", ⌘Z"); key("⇧⌘Z") }
      steps.append { look(", ⇧⌘Z") }
    }
    // an event of the app's ends the undo group each stretch is typed in, as the next key's does
    func stretch(_ text: String) {
      steps.append {
        d.type(text)
        (d.window.firstResponder as? NSTextView)?.breakUndoCoalescing()
        NSApp.postEvent(NSEvent.otherEvent(with: .applicationDefined, location: .zero, modifierFlags: [], timestamp: ProcessInfo.processInfo.systemUptime,
          windowNumber: d.window.windowNumber, context: nil, subtype: 0, data1: 0, data2: 0)!, atStart: false)
      }
    }
    func find() { steps.append { d.key("f", code: 3, mods: .command) } }
    // a board with a step to take back and one to bring back
    steps.append {
      d.model.perform("New Card") { $0.cards.append(Card(id: "a", x: 2496, y: 0, text: "Milk")) }
    }
    steps.append { d.model.perform("New Card") { $0.cards.append(Card(id: "b", x: 2496, y: 240, text: "Mint")) } }
    steps.append { d.model.perform("New Card") { $0.cards.append(Card(id: "c", x: 2496, y: 480, text: "Eggs")) } }
    steps.append { d.model.undoManager.undo(); board = names() }
    find()
    nothing("nothing typed", "", hits: 0)
    stretch("Mi")
    stretch("lk")
    // the field hands a short text to the finder well after it shows it
    var pause = 0.15
    func awaitHits() { steps.append { pause = 0.8 } }
    func then(_ what: String, _ text: String, undo: Bool, redo: Bool, hits: Int, _ way: String) {
      steps.append { check(what, text, undo: undo, redo: redo, hits: hits); key(way) }
    }
    awaitHits()
    then("typed", "Milk", undo: true, redo: false, hits: 1, "⌘Z")
    awaitHits()
    then("⌘Z", "Mi", undo: true, redo: true, hits: 2, "⌘Z")
    then("⌘Z twice", "", undo: false, redo: true, hits: 0, "⌘Z")
    then("⌘Z past the typing", "", undo: false, redo: true, hits: 0, "⇧⌘Z")
    awaitHits()
    then("⇧⌘Z", "Mi", undo: true, redo: true, hits: 2, "⇧⌘Z")
    then("⇧⌘Z twice", "Milk", undo: true, redo: false, hits: 1, "⇧⌘Z")
    steps.append { check("⇧⌘Z past the typing", "Milk", undo: true, redo: false, hits: 1); ground() }
    // the field keeps its text, but not its typing to take back
    find()
    nothing("Find left and come back to", "Milk", hits: 1)
    // Tab leaves the keyboard in Find
    steps.append { d.key("\t", code: 48) }
    steps.append {
      key("⌘Z")
      if names() != board { done("Tab, then ⌘Z: the board has \(names())") }
    }
    // on the board, its own steps, one at a time and none of Find's
    find()
    stretch("Mi")
    steps.append { ground() }
    steps.append {
      key("⌘Z")
      if names() != Array(board.dropLast()) { done("the board clicked, ⌘Z: the board has \(names())") }
      key("⇧⌘Z")
      if names() != board { done("the board clicked, ⇧⌘Z: the board has \(names())") }
    }
    // ⌘F, ⌘G and ⇧⌘G while a name or a card is written end that, keep what was typed as one step, and find (#712)
    func written(_ what: String, _ old: String, _ text: String, _ way: String, then: @escaping @MainActor () -> Void) {
      var before: [String] = []
      steps.append {
        before = board
        board = board.map { $0 == old ? text : $0 }
        if !d.enabled("f", mods: .command) { done("\(what): Find… is disabled") }
        key(way)
      }
      awaitHits()
      steps.append {
        if d.canvas.editing != nil || d.canvas.renaming != nil { done("\(what): \(way) left the writing open") }
        if names() != board { done("\(what): \(way) left \(names()), want \(board)") }
        then()
      }
      steps.append { ground() }
      steps.append {
        key("⌘Z")
        if names() != before { done("\(what), the board clicked, ⌘Z: the board has \(names()), want \(before)") }
        key("⇧⌘Z")
        if names() != board { done("\(what), the board clicked, ⇧⌘Z: the board has \(names()), want \(board)") }
      }
    }
    func hit() -> Int {
      guard let range = d.wc.finder.boardClient?.firstSelectedRange, range.length == 2 else { done("no hit is selected") }
      return range.location
    }
    var found = 0
    steps.append { d.canvas.beginRename("l") }
    stretch("Shopping")
    written("a lane's name", "Full", "Shopping", "⌘F") {
      guard let field = d.window.firstResponder as? NSTextView, field.isFieldEditor, field.string == "Mi" else { done("a lane's name: ⌘F did not put the caret in Find") }
    }
    find()
    nothing("Find over a lane's rename", "Mi", hits: 2)
    steps.append { d.canvas.beginEdit("a") }
    stretch(" jam")
    written("a card", "Milk", "Milk jam", "⌘G") {
      if d.window.firstResponder !== d.canvas { done("a card: ⌘G left the keyboard off the board") }
      found = hit()
    }
    steps.append { d.canvas.beginEdit("b") }
    stretch(" tea")
    written("another card", "Mint", "Mint tea", "⇧⌘G") {
      if d.window.firstResponder !== d.canvas { done("another card: ⇧⌘G left the keyboard off the board") }
      if hit() == found { done("⌘G, then ⇧⌘G: both went to the hit at \(found)") }
    }
    // in Find itself the caret stays there
    find()
    steps.append { d.wc.place(origin: NSPoint(x: -9000, y: -9000), zoom: 1); key("⌘G") }
    steps.append {
      if (d.window.firstResponder as? NSTextView)?.isFieldEditor != true { done("⌘G in Find took the keyboard from it") }
      if !["a", "b"].contains(where: d.canvas.isVisible) { done("⌘G in Find went to no hit") }
    }
    func next() {
      if steps.isEmpty { done(nil) }
      let step = steps.removeFirst()
      d.later(pause) { MainActor.assumeIsolated { pause = 0.15; step(); next() } }
    }
    next()
  }
}

extension SelfTest {
  /// What the finder asks to see of a lane or card longer than the window is in view, whichever end the board showed: the
  /// lane's name, and a line far down a card, on either side (#622).
  fileprivate static func findLong(_ d: Driver) {
    let name = "find-long"
    let client = BoardFinderClient(canvas: d.canvas), text = client.string as NSString
    d.wc.actualSize(nil)
    d.key("f", code: 3, mods: .command)
    func find(_ word: String, from: NSPoint) {
      d.wc.place(origin: from, zoom: 1)
      client.scrollRangeToVisible(text.range(of: word))
    }
    func check(_ word: String, _ how: String) {
      guard let hit = client.rects(forCharacterRange: text.range(of: word))?.first?.rectValue else { finish(name, "no place for \(word)") }
      // less what the find bar and the scrollers cover
      let v = d.canvas.visibleRect, i = d.wc.scrollView.contentView.contentInsets
      let shown = NSRect(x: v.minX + i.left, y: v.minY + i.top, width: v.width - i.left - i.right, height: v.height - i.top - i.bottom)
      if !shown.contains(hit) { finish(name, "\(word), found \(how), is at \(hit), out of \(shown)") }
    }
    d.later(1) {
      for word in ["Tallname", "Widename", "front needle", "back needle", "Tallname"] {
        for from in [NSPoint(x: 2400, y: -900), NSPoint(x: 2400, y: 2400), NSPoint(x: 480, y: 4300)] {
          find(word, from: from)
          check(word, "from \(from)")
        }
      }
      // the turn pans too, to the back's top
      d.canvas.turn(nil)
      find("back needle", from: NSPoint(x: 2400, y: -900))
      d.later(1.5) {
        check("back needle", "with the card's front up")
        finish(name, nil)
      }
    }
  }
}

extension SelfTest {
  /// A click on the last line of either side of an edited card lands in the editor.
  fileprivate static func caretClick(_ d: Driver) {
    let name = "caret-click"
    for back in [false, true] {
      d.canvas.turn(back ? "a" : nil)
      d.canvas.beginEdit("a")
      guard let e = d.canvas.editing else { finish(name, "no editor") }
      let f = e.view.frame
      let card = d.canvas.drawnRect(d.board.card("a")!)
      let p = NSPoint(x: card.x + card.w / 2, y: card.y + card.h - (back ? Typo.backPad : Typo.padY) - Typo.line / 2)
      let side = back ? "back" : "front"
      if d.window.contentView?.hitTest(d.window.contentView!.superview!.convert(d.point(p), from: nil)) !== e.view {
        finish(name, "the last line of the \(side) is outside its \(f.height) pt editor")
      }
      d.clickInText(p)
      if d.canvas.editing == nil { finish(name, "a click on the \(side) ended editing") }
      d.canvas.endEditing()
    }
    finish(name, nil)
  }
}

extension SelfTest {
  /// The notes begin below the whole title, of one line or more, in their editor and to a find or a click as drawn, and
  /// the back keeps its size as the editor opens and closes (#644).
  fileprivate static func notesBelowTitle(_ d: Driver) {
    let name = "notes-below-title"
    for (id, lines) in [("one", 1), ("two", 2), ("four", 4)] as [(String, CGFloat)] {
      for zoom in [1, 1.3] as [CGFloat] {
        d.wc.place(origin: NSPoint(x: -40, y: -40), zoom: zoom)
        d.canvas.turn(id)
        guard let c = d.board.card(id), let notes = c.notes else { finish(name, "fixture missing") }
        let back = d.canvas.doc(d.canvas.drawnRect(c))
        let drawn = Typo.back(text: c.text, notes: notes, placeholder: false), first = drawn.length - (notes as NSString).length
        // where the card draws the line of the notes' character `i`
        func y(_ i: Int) -> CGFloat { back.minY + Typo.backPad + TextMetrics.caret(drawn, width: back.width - 2 * Typo.backPad, at: first + i).minY }
        if y(0) != back.minY + Typo.backPad + lines * Typo.line { finish(name, "the title of \(id) has not \(lines) lines") }
        d.canvas.beginEdit(id)
        guard let v = d.canvas.editing?.view, let manager = v.layoutManager else { finish(name, "no editor") }
        for i in [0, (notes as NSString).length - 1] {
          let line = manager.lineFragmentRect(forGlyphAt: manager.glyphIndexForCharacter(at: i), effectiveRange: nil)
          let at = v.frame.minY + v.textContainerOrigin.y + line.minY
          // the editor's text is set 1 pt higher than the card's, which is put on whole pixels
          if abs(at + 1 - y(i)) > 0.5 { finish(name, "character \(i) of the notes of \(id) is drawn at \(y(i)), edited at \(at) at \(zoom)") }
        }
        let during = d.canvas.doc(d.canvas.drawnRect(d.board.card(id)!))
        d.canvas.endEditing()
        let after = d.canvas.doc(d.canvas.drawnRect(d.board.card(id)!))
        if during != back || after != back { finish(name, "the back of \(id) goes from \(back) to \(during) to \(after)") }
        let found = d.canvas.textRects(SearchIndex.Entry(id: id, side: .back, range: NSRange()), NSRange(location: 0, length: 1)).first?.minY
        if found != y(0) { finish(name, "the notes of \(id) are drawn at \(y(0)), found at \(found ?? -1)") }
      }
    }
    finish(name, nil)
  }
}

extension SelfTest {
  /// A click opens the link drawn there, on the front and in the notes, and nothing beside it, dragged or in an editor;
  /// the pointer shows a hand over it. What opens is kept here, and no page loaded.
  @MainActor fileprivate static func links(_ d: Driver) {
    let name = "links"
    // in front, as a click that brings the window there opens nothing
    NSApp.activate(ignoringOtherApps: true)
    d.window.makeKeyAndOrderFront(nil)
    d.later(0.5) {
      guard d.window.isKeyWindow else {
        print("SKIP \(name): the window does not come to the front")
        fflush(stdout)
        exit(2)
      }
      clicksOnLinks(d, name)
    }
  }

  @MainActor private static func clicksOnLinks(_ d: Driver, _ name: String) {
    var opened: [String] = []
    d.canvas.core.openLink = { opened.append($0) }
    func expect(_ what: String, _ want: [String], _ act: () -> Void) {
      act()
      if opened != want { finish(name, "\(what) opened \(opened), not \(want)") }
      opened = []
    }
    // on the second line, in the middle of the address and on the word before it
    let link = NSPoint(x: 100, y: 48), word = NSPoint(x: 24, y: 48)
    for (p, hand) in [(link, true), (word, false), (link, true), (NSPoint(x: 100, y: 300), false)] {
      // as its tracking area hands it on, which a made-up event does not reach
      d.canvas.mouseMoved(with: d.event(.mouseMoved, p))
      if d.canvas.hand != hand { finish(name, "\(hand ? "no" : "a") hand at \(p)") }
    }
    // another window in front of the board's
    let other = NSWindow(contentRect: NSRect(x: 0, y: 0, width: 100, height: 100), styleMask: .titled, backing: .buffered, defer: false)
    other.isReleasedWhenClosed = false
    other.makeKeyAndOrderFront(nil)
    if !other.isKeyWindow { finish(name, "the other window did not come to the front") }
    expect("a click that brings the window forward", []) { d.click(link) }
    if !d.window.isKeyWindow || d.canvas.selection != ["a"] { finish(name, "a click on a link did not bring the window forward and select its card") }
    other.close()
    expect("a click", ["https://example.org/a"]) { d.click(link) }
    // it adds to the selection, and takes from it
    expect("a ⌘-click", []) { d.click(link, mods: .command) }
    // for a ⌃-click too AppKit asks for the menu, and waits in it
    expect("a right-click", []) { if d.canvas.menu(for: d.event(.rightMouseDown, link)) == nil { finish(name, "no menu on a link") } }
    expect("a click on the word before it", []) { d.click(word) }
    // the first line of its two
    expect("a click on a link's short line", ["https://example.org/address_over_two_lines"]) { d.click(NSPoint(x: 510, y: 24)) }
    expect("a click right of a link's short line", []) { d.click(NSPoint(x: 696, y: 24)) }
    expect("a drag there and back", []) {
      d.mouse(.leftMouseDown, link)
      for x in [120.0, 100] { d.mouse(.leftMouseDragged, NSPoint(x: x, y: 48)) }
      d.mouse(.leftMouseUp, link)
    }
    expect("a click that ends another card's edit", []) {
      d.canvas.beginEdit("b")
      d.click(link)
    }
    if d.canvas.editing != nil || d.canvas.selection != ["a"] { finish(name, "a click on a link in another card did not end the edit and select its card") }
    expect("a click that ends a lane's rename", []) {
      d.canvas.beginRename("l")
      d.click(link)
    }
    if d.canvas.renaming != nil || d.canvas.selection != ["a"] { finish(name, "a click on a link did not end the rename and select its card") }
    expect("a click in the editor", []) {
      d.canvas.beginEdit("a")
      d.clickInText(link)
    }
    if d.canvas.editing == nil { finish(name, "a click on the link ended the edit") }
    d.canvas.endEditing()
    d.canvas.turn("a")
    // after the turn's spring
    d.later(0.9) {
      expect("a click in the notes", ["https://example.org/b"]) { d.click(NSPoint(x: 60, y: 60)) }
      expect("a click right of it", []) { d.click(NSPoint(x: 400, y: 60)) }
      finish(name, nil)
    }
  }

  /// A card's text stays on the same pixels when its editor opens, on either side, in light and
  /// dark, at zooms that put the card between pixels.
  fileprivate static func editInPlace(_ d: Driver) {
    let name = "edit-in-place"
    skipUnlessVisible(name, d)
    var steps: [(zoom: CGFloat, dark: Bool, back: Bool)] = []
    for zoom in [0.89, 1, 1.3] as [CGFloat] { for dark in [false, true] { for back in [false, true] { steps.append((zoom, dark, back)) } } }
    // every step's count, with -BreezyCaptureOut <json> kept as the plant editor-shift's capture
    // (scripts/test/mac-plants.test.ts), and the first that changed failing the test
    var rows: [[Double]] = [], failure: String?
    func next() {
      guard let (zoom, dark, back) = steps.popLast() else {
        if let out = UserDefaults.standard.string(forKey: "BreezyCaptureOut") {
          let capture: [String: Any] = ["fields": ["zoom", "dark", "back", "changed"], "rows": rows]
          try? JSONSerialization.data(withJSONObject: capture).write(to: URL(fileURLWithPath: out))
        }
        finish(name, failure)
      }
      NSApp.appearance = NSAppearance(named: dark ? .darkAqua : .aqua)
      d.canvas.turn(back ? "a" : nil)
      d.wc.place(origin: NSPoint(x: -40, y: -40), zoom: zoom)
      // after the turn's spring
      d.later(0.9) {
        let before = d.image()
        d.canvas.beginEdit("a")
        d.canvas.editing?.view.insertionPointColor = .clear
        d.later(0.3) {
          let during = d.image()
          d.canvas.endEditing()
          let r = d.canvas.doc(d.canvas.drawnRect(d.board.card("a")!)).insetBy(dx: 2, dy: 2)
          let n = d.differing(before, during, in: r)
          let side = back ? "back" : "front"
          rows.append([Double(zoom), dark ? 1 : 0, back ? 1 : 0, Double(n)])
          if n > 10 && failure == nil { failure = "\(n) pixels of the \(side) change when it is edited at \(zoom) in \(dark ? "dark" : "light")" }
          next()
        }
      }
    }
    next()
  }
}

extension SelfTest {
  /// The scroll view's document is the board: its cards and lanes and a margin round them of the view's longer side
  /// at the least zoom, whatever the view showed, so that its edge shows only while the view is pulled past it, and
  /// AppKit springs it back. Grown at its left and top and shrunk back, by a card, nothing on screen moves. With
  /// -BreezyShots <dir> it captures each step.
  /// Two fingers moving left and up together pan the view both ways together: an NSScrollView takes a scroll along the
  /// axis it starts on only, unless told otherwise, and the owner's diagonal pans each moved one way (2611.0.205).
  fileprivate static func diagonalPan(_ d: Driver) {
    let name = "diagonal-pan", sv = d.wc.scrollView, c = d.canvas
    func scroll(_ phase: CGScrollPhase, _ dx: Int32, _ dy: Int32) {
      let e = CGEvent(scrollWheelEvent2Source: nil, units: .pixel, wheelCount: 2, wheel1: dy, wheel2: dx, wheel3: 0)!
      e.setIntegerValueField(.scrollWheelEventIsContinuous, value: 1)
      e.setIntegerValueField(.scrollWheelEventScrollPhase, value: Int64(phase.rawValue))
      sv.scrollWheel(with: NSEvent(cgEvent: e)!)
    }
    d.later(0.5) {
      let before = c.showing.origin
      scroll(.began, 0, 0)
      var steps = 10
      func step() {
        scroll(.changed, 12, 10)
        steps -= 1
        guard steps == 0 else { return d.later(0.016, step) }
        scroll(.ended, 0, 0)
        d.later(1.0) {
          let after = c.showing.origin, moved = (x: abs(after.x - before.x), y: abs(after.y - before.y))
          if moved.x < 50 || moved.y < 50 {
            finish(name, "a pan of 120 by 100 pt moved the view \(Int(moved.x)) by \(Int(moved.y)) pt, from \(before) to \(after) at \(sv.magnification)")
          }
          finish(name, nil)
        }
      }
      d.later(0.016, step)
    }
  }

  fileprivate static func boundedBoard(_ d: Driver) {
    let name = "bounded-board"
    let c = d.canvas, sv = d.wc.scrollView, clip = sv.contentView, grid = d.wc.grid
    let shots = UserDefaults.standard.string(forKey: "BreezyShots")
    func shot(_ step: String) {
      guard let shots else { return }
      try? d.image().representation(using: .png, properties: [:])?.write(to: URL(fileURLWithPath: shots).appendingPathComponent("\(step).png"))
    }
    func near(_ a: NSPoint, _ b: NSPoint, within e: CGFloat = 0.01) -> Bool { abs(a.x - b.x) <= e && abs(a.y - b.y) <= e }
    func edgeShows() -> Bool { !grid.paperFrame.insetBy(dx: -0.5, dy: -0.5).contains(grid.convert(clip.bounds, from: clip)) }
    func bounded(_ when: String) {
      let content = BoardBounds.extent(d.board.cards.map(c.drawnRect) + d.board.lanes.map(\.rect))
      let s = c.showing, b = c.bounds
      let margin = BoardBounds.margin(w: sv.frame.width, h: sv.frame.height, leastZoom: sv.minMagnification)
      let want = BoardBounds.board(content, margin: margin, shown: Rect(x: s.minX, y: s.minY, w: s.width, h: s.height))
      if b != NSRect(x: want.x, y: want.y, width: want.w, height: want.h) {
        finish(name, "\(when): the document is \(b), the board \(want); the view \(s) at \(sv.magnification), scrolling \(sv.scrolling), magnifying \(sv.magnifying), scrollers hidden \(sv.horizontalScroller?.isHidden ?? true) \(sv.verticalScroller?.isHidden ?? true)")
      }
      if c.frame.size != b.size { finish(name, "\(when): the document's frame is \(c.frame.size), the board's \(b.size)") }
      if !b.insetBy(dx: -0.01, dy: -0.01).contains(s) { finish(name, "\(when): the view shows \(s), past the board \(b)") }
      if edgeShows() { finish(name, "\(when): the edge shows, the paper \(grid.paperFrame) under \(grid.convert(clip.bounds, from: clip))") }
    }
    func screen(_ id: String) -> NSPoint { c.convert(c.doc(c.drawnRect(d.board.card(id)!)).origin, to: nil) }
    func centre() -> NSPoint { NSPoint(x: c.showing.midX, y: c.showing.midY) }
    // AppKit puts the scroll position on whole pixels, which a zoom's centre can be half a screen point from
    func centred(_ mid: NSPoint) -> Bool { near(centre(), mid, within: 0.5 / sv.magnification) }
    bounded("opened")
    shot("opened")
    d.wc.place(origin: c.bounds.origin, zoom: 1)
    bounded("at the top left")
    shot("top-left")
    let corner = c.bounds, shown = c.showing, a = screen("a"), at = clip.bounds.origin
    // a card far up and to the left grows the board there: the clip view's points move, what shows does not
    d.model.perform("Far") { $0.cards.append(Card(id: "far", x: corner.minX - 2400, y: corner.minY - 1200, text: "Far")) }
    let grown = CGVector(dx: corner.minX - c.bounds.minX, dy: corner.minY - c.bounds.minY)
    if grown.dx < 2400 || grown.dy < 1200 { finish(name, "a card past the top left grew the board by \(grown)") }
    if !near(c.showing.origin, shown.origin) { finish(name, "growing moved the view from \(shown.origin) to \(c.showing.origin)") }
    if !near(screen("a"), a) { finish(name, "growing moved card a on screen from \(a) to \(screen("a"))") }
    if !near(clip.bounds.origin, NSPoint(x: at.x + grown.dx, y: at.y + grown.dy)) { finish(name, "the scroll position is \(clip.bounds.origin)") }
    // taken away and not undone, as an undo goes on to where the card was
    d.model.perform("Gone") { $0.cards.removeAll { $0.id == "far" } }
    if c.bounds != corner { finish(name, "the board is \(c.bounds) once the far card went, was \(corner)") }
    if !near(c.showing.origin, shown.origin) || !near(screen("a"), a) { finish(name, "shrinking moved what shows") }
    // zoomed out around the middle over the cards, the board holds all the view shows as it is, and the middle holds
    d.wc.place(origin: NSPoint(x: -300, y: -200), zoom: 1)
    let mid = centre()
    sv.setMagnification(0.25, centeredAt: c.clipPoint(mid))
    if c.bounds != corner { finish(name, "zooming out changed the board to \(c.bounds), was \(corner)") }
    if !centred(mid) { finish(name, "zooming out moved the middle from \(mid) to \(centre())") }
    if !c.bounds.insetBy(dx: -0.01, dy: -0.01).contains(c.showing) { finish(name, "zoomed out, the view shows \(c.showing) past the board \(c.bounds)") }
    d.later(0.4) {
      bounded("zoomed out")
      shot("zoomed-out")
      sv.setMagnification(1, centeredAt: c.clipPoint(mid))
      if !centred(mid) { finish(name, "zooming in moved the middle from \(mid) to \(centre())") }
      d.later(0.4) {
        bounded("zoomed back in")
        if c.bounds != corner { finish(name, "the board is \(c.bounds) after zooming back, was \(corner)") }
        d.wc.place(origin: corner.origin, zoom: 1)
        pull(d, name: name, down: true, held: 1.5, edgeShows: edgeShows, shot: shot) {
          bounded("after the pull down")
          pull(d, name: name, down: false, edgeShows: edgeShows, shot: shot) {
            bounded("after the pull right")
            pullsAfterZooms(d, name: name, corner: corner, edgeShows: edgeShows, shot: shot) {
              boundedAnyway(d, name: name, corner: corner, bounded: bounded) {
                undonePastTheEdge(d, name: name, corner: corner, bounded: bounded) { finish(name, nil) }
              }
            }
          }
        }
      }
    }
  }

  /// An undo that takes away a card made past the edge goes to where it was, on the board all the same, with less
  /// motion and with all of it; something changed amid the pan leaves it so.
  private static func undonePastTheEdge(_ d: Driver, name: String, corner: NSRect, bounded: @escaping (String) -> Void,
                                        then: @escaping () -> Void) {
    let sv = d.wc.scrollView, c = d.canvas
    func undone(_ less: Bool, _ next: @escaping () -> Void) {
      let when = "after an undo past the edge, less motion \(less)"
      Spring.less = less
      d.wc.place(origin: corner.origin, zoom: 1)
      let far = NSRect(x: corner.minX - 2400, y: corner.minY - 1200, width: 240, height: 48)
      d.model.perform("Far") { $0.cards.append(Card(id: "far", x: far.minX, y: far.minY, text: "Far")) }
      // the undo manager closes its group at the next event
      d.later(0.3) {
        d.model.undoManager.undo()
        if d.board.card("far") != nil { finish(name, "undo left the far card") }
        if sv.animating == less { finish(name, "\(when): the view \(less ? "glides" : "does not glide")") }
        if !less { d.model.perform("Colour") { $0.setColor(["a"], 2) } }
        d.later(1.5) {
          if sv.animating { finish(name, "\(when): still gliding after 1.5 s") }
          if !c.showing.intersects(far) { finish(name, "\(when): the view shows \(c.showing), not where the card was, \(far)") }
          bounded(when)
          next()
        }
      }
    }
    undone(true) { undone(false, then) }
  }

  /// A pan straight after a zoom is a pan, held at the edge as any other: whether the zoom was set at once, a spring the
  /// scroll stops, or a pinch held still past the rest before it lifted. From the board's top left, zoomed out around
  /// it, a mouse's wheel turned up and left stops at the edge, and a trackpad pulls past it.
  private static func pullsAfterZooms(_ d: Driver, name: String, corner: NSRect, edgeShows: @escaping () -> Bool,
                                      shot: @escaping (String) -> Void, then: @escaping () -> Void) {
    let sv = d.wc.scrollView, clip = sv.contentView, c = d.canvas, nc = NotificationCenter.default
    func atCorner(_ next: @escaping () -> Void) {
      d.wc.place(origin: corner.origin, zoom: 1)
      d.later(0.3, next)
    }
    func wheel(_ after: String) {
      let before = c.bounds, at = c.showing.origin
      let e = CGEvent(scrollWheelEvent2Source: nil, units: .line, wheelCount: 2, wheel1: 3, wheel2: 3, wheel3: 0)!
      sv.scrollWheel(with: NSEvent(cgEvent: e)!)
      if c.bounds != before || c.showing.origin != at {
        finish(name, "a wheel turned past the top left \(after) moved the view to \(c.showing.origin) on \(c.bounds), was \(at) on \(before)")
      }
    }
    // a selection box held at the view's top left scrolls the board there, as far as its edge
    func edgeScroll(_ after: String, then next: @escaping () -> Void) {
      let before = c.bounds, s = c.showing, z = sv.magnification
      d.mouse(.leftMouseDown, NSPoint(x: s.minX + 300 / z, y: s.minY + 300 / z))
      d.mouse(.leftMouseDragged, NSPoint(x: s.minX + 4 / z, y: s.minY + 4 / z))
      d.later(0.6) {
        let now = c.showing.origin
        d.mouse(.leftMouseUp, NSPoint(x: now.x + 4 / z, y: now.y + 4 / z))
        if c.bounds != before || now != before.origin {
          finish(name, "a selection box held at the top left \(after) scrolled the view to \(now) on \(c.bounds), the board was \(before)")
        }
        next()
      }
    }
    atCorner {
      sv.setMagnification(0.5, centeredAt: clip.bounds.origin)
      wheel("after a zoom")
      edgeScroll("after a zoom") {
      pull(d, name: name, down: true, as: "down after a zoom", edgeShows: edgeShows, shot: shot) {
        atCorner {
          sv.springMagnification(to: 0.5, centeredAt: clip.bounds.origin)
          d.later(0.05) {
            wheel("during a spring zoom")
            pull(d, name: name, down: true, as: "down after a spring zoom", edgeShows: edgeShows, shot: shot) {
              atCorner {
                // a pinch, as AppKit brackets one, held still past the rest before it lifts
                nc.post(name: NSScrollView.willStartLiveMagnifyNotification, object: sv)
                sv.setMagnification(0.5, centeredAt: clip.bounds.origin)
                d.later(0.3) {
                  nc.post(name: NSScrollView.didEndLiveMagnifyNotification, object: sv)
                  d.later(0.3) {
                    wheel("after a pinch held still")
                    edgeScroll("after a pinch held still") {
                      pull(d, name: name, down: true, as: "down after a pinch held still", edgeShows: edgeShows, shot: shot) {
                        // a zoom whose proposals' sizes are not whole points
                        atCorner {
                          sv.setMagnification(0.7312, centeredAt: clip.bounds.origin)
                          edgeScroll("after a zoom to 73.12 %", then: then)
                        }
                      }
                    }
                  }
                }
              }
            }
          }
        }
      }
      }
    }
  }

  /// A trackpad's two fingers pull the view down, or right, past the board's top or left edge: AppKit stretches it,
  /// and the edge shows, plain, for as long as they hold it; let go, it springs back and the board stays as it was.
  private static func pull(_ d: Driver, name: String, down: Bool, as label: String? = nil, held: Double = 0.1, edgeShows: @escaping () -> Bool,
                           shot: @escaping (String) -> Void, then: @escaping () -> Void) {
    let sv = d.wc.scrollView, c = d.canvas
    let way = label ?? (down ? "down" : "right"), before = c.bounds
    func scroll(_ phase: CGScrollPhase, _ delta: Int32) {
      let e = CGEvent(scrollWheelEvent2Source: nil, units: .pixel, wheelCount: 2, wheel1: down ? delta : 0, wheel2: down ? 0 : delta, wheel3: 0)!
      e.setIntegerValueField(.scrollWheelEventIsContinuous, value: 1)
      e.setIntegerValueField(.scrollWheelEventScrollPhase, value: Int64(phase.rawValue))
      let n = NSEvent(cgEvent: e)!
      MainActor.assumeIsolated { sv.frames?.observe(n) }
      sv.scrollWheel(with: n)
    }
    // what the recording holds from the pull on, for a failure to show: the frames' view and board tops and phases,
    // and the scrollers
    let began = ProcessInfo.processInfo.systemUptime * 1000
    @MainActor func evidence(since t0: Double) -> String {
      let r = c.core.flight.recording(), f = Flight.frameFields
      let rows = (r.frames?.rows ?? []).filter { ($0[0] ?? 0) >= t0 }.map { row in
        ["t", "zoom", "camY", "boardY", "boardH", "wheelPhase", "momentumPhase"].map { k in row[f.firstIndex(of: k)!].map { String(format: "%.1f", k == "t" ? $0 - t0 : $0) } ?? "-" }.joined(separator: " ")
      }
      return "scrollers \(sv.scrollerStyle == .legacy ? "legacy" : "overlay"), scale \(d.window.backingScaleFactor); frames (t zoom camY boardY boardH wheel momentum): \(rows.joined(separator: " | "))"
    }
    scroll(.began, 0)
    var steps = 12
    func step() {
      scroll(.changed, 30)
      steps -= 1
      guard steps == 0 else { return d.later(0.016, step) }
      d.later(held) {
        let s = c.showing
        if c.bounds != before { finish(name, "held \(way) past the edge for \(held) s, the board took in the stretch: \(c.bounds), was \(before)") }
        if down ? s.minY >= c.bounds.minY : s.minX >= c.bounds.minX { finish(name, "the pull \(way) did not stretch past the edge: \(s) on \(c.bounds)") }
        if !edgeShows() { finish(name, "pulled \(way) past the edge, no edge shows") }
        shot("pulled-" + way.replacingOccurrences(of: " ", with: "-"))
        scroll(.ended, 0)
        d.later(1.5) {
          // the board stays as it was: zoomed out, AppKit's own bounce stops up to 10 px short of the edge, where the
          // scroll view puts the view on it
          let b = c.bounds, s = c.showing, px = 1 / (d.window.backingScaleFactor * sv.magnification), short = 12 * px
          let gap = down ? before.minY - b.minY : before.minX - b.minX
          let leftShort = (0...short).contains(gap) && abs((down ? s.minY : s.minX) - (down ? b.minY : b.minX)) <= px + 1
            && (down ? b.minX == before.minX && b.width == before.width && b.maxY == before.maxY
                     : b.minY == before.minY && b.height == before.height && b.maxX == before.maxX)
          if b != before && !leftShort {
            finish(name, "the pull \(way) left the board at \(b), was \(before), the view at \(s); \(MainActor.assumeIsolated { evidence(since: began) })")
          }
          then()
        }
      }
    }
    d.later(0.016, step)
  }
}

extension SelfTest {
  /// A trackpad's pinch, as the window server sends one: a gesture event of HID type zoom, `m` the magnification's
  /// change, in phase began 1, changed 2 or ended 4, at window point `p`.
  static func magnifyEvent(_ phase: Int64, _ m: Double, at p: NSPoint, in w: NSWindow) -> NSEvent {
    gestureEvent(8, at: p, in: w) {
      $0.setDoubleValueField(CGEventField(rawValue: 113)!, value: m)
      $0.setIntegerValueField(CGEventField(rawValue: 132)!, value: phase)
    }
  }

  /// A trackpad's gesture of HID type `type`, at window point `p`: 22 is a two-finger double tap.
  static func gestureEvent(_ type: Int64, at p: NSPoint, in w: NSWindow, _ set: (CGEvent) -> Void = { _ in }) -> NSEvent {
    let e = CGEvent(source: nil)!
    e.type = CGEventType(rawValue: 29)!
    e.setIntegerValueField(CGEventField(rawValue: 110)!, value: type)
    set(e)
    let screen = w.convertPoint(toScreen: p)
    e.location = CGPoint(x: screen.x, y: (NSScreen.screens.first?.frame.height ?? 0) - screen.y)
    return NSEvent(cgEvent: e)!
  }

  /// Whatever got the view there, at rest it shows no edge: after a trackpad's pinch out at the corner and back in,
  /// and as the window grows at the board's bottom right, at once.
  fileprivate static func boundedAnyway(_ d: Driver, name: String, corner: NSRect, bounded: @escaping (String) -> Void,
                                        then: @escaping () -> Void) {
    let sv = d.wc.scrollView, clip = sv.contentView, c = d.canvas
    func pinch(_ deltas: [Double], at p: NSPoint, atEdge: Bool = false, then next: @escaping () -> Void) {
      var events: [(Int64, Double)] = [(1, 0)] + deltas.map { (2, $0) } + [(4, 0)]
      // AppKit zooms a pinch about the cursor
      let screen = d.window.convertPoint(toScreen: p)
      CGWarpMouseCursorPosition(CGPoint(x: screen.x, y: (NSScreen.screens.first?.frame.height ?? 0) - screen.y))
      let held = c.convert(p, from: nil)
      // the scrollers' knobs change with the zoom only, as AppKit's over a document that stays
      // as AppKit shows them at its next frame: it brings its scrollers up to date then, not at each step
      func knobs() -> [CGFloat] {
        sv.reflectScrolledClipView(clip)
        return [sv.horizontalScroller, sv.verticalScroller].map { $0.map { $0.knobProportion } ?? 0 }
      }
      func steady(_ was: [CGFloat], _ when: String) {
        if zip(was, knobs()).contains(where: { abs($0 - $1) > 0.002 }) { finish(name, "\(when), at a steady zoom, the scrollers' knobs went from \(was) to \(knobs())") }
      }
      var before = knobs()
      func step() {
        guard !events.isEmpty else {
          // inside the board: AppKit's knobs shrink while the view is past its edge, as a pinch at the corner leaves it
          let (end, z, inside) = (knobs(), sv.magnification, c.bounds.insetBy(dx: -0.5, dy: -0.5).contains(c.showing))
          return d.later(0.8) {
            if sv.magnification == z && inside { steady(end, "a pinch at rest") }
            next()
          }
        }
        let (phase, m) = events.removeFirst()
        sv.magnify(with: magnifyEvent(phase, m, at: p, in: d.window))
        if phase == 1 { steady(before, "a pinch begun") }
        before = knobs()
        d.later(0.016) {
          // the board under the view at every step, and the board point under the fingers stays there; at the board's
          // edge AppKit shows past it for that, or slips along it, as on any document
          let px = 1 / (d.window.backingScaleFactor * sv.magnification) + 0.01
          if !atEdge && !c.bounds.insetBy(dx: -px, dy: -px).contains(c.showing) {
            finish(name, "pinching \(m < 0 ? "out" : "in") at \(sv.magnification), the view shows \(c.showing) past the board \(c.bounds)")
          }
          let under = c.convert(p, from: nil), slip = hypot(under.x - held.x, under.y - held.y) * sv.magnification
          if !atEdge && slip > 1 { finish(name, "pinching \(m < 0 ? "out" : "in") at \(sv.magnification), the board slipped \(slip) pt from under the fingers") }
          step()
        }
      }
      step()
    }
    // a card far out, gone while a gesture holds the view over it, as undone or deleted elsewhere mid-pan: the board
    // stays under the view, which AppKit else puts back inside at its next step
    func heldLive(then next: @escaping () -> Void) {
      let nc = NotificationCenter.default, far = NSPoint(x: corner.maxX + 9000, y: corner.midY)
      d.model.perform("Far") { $0.cards.append(Card(id: "far", x: Double(far.x), y: Double(far.y), text: "Far")) }
      d.wc.place(origin: NSPoint(x: far.x - 300, y: far.y - 200), zoom: 1)
      d.later(0.3) {
        let at = c.showing.origin
        nc.post(name: NSScrollView.willStartLiveScrollNotification, object: sv)
        d.model.undoManager.undo()
        func held(_ when: String) {
          if d.board.card("far") != nil { finish(name, "undo left the far card") }
          if !c.bounds.insetBy(dx: -0.01, dy: -0.01).contains(c.showing) || c.showing.origin != at {
            finish(name, "a far card gone \(when), the view shows \(c.showing), was at \(at), on the board \(c.bounds)")
          }
        }
        held("in a live scroll")
        d.later(0.3) {
          held("in a live scroll, a moment on")
          nc.post(name: NSScrollView.didEndLiveScrollNotification, object: sv)
          next()
        }
      }
    }
    func grow(_ zoom: CGFloat, then next: @escaping () -> Void) {
      let w = d.window, frame = w.frame
      d.wc.place(origin: .zero, zoom: zoom)
      let b = c.bounds, size = c.showing.size
      d.wc.place(origin: NSPoint(x: b.maxX - size.width, y: b.maxY - size.height), zoom: zoom)
      d.later(0.3) {
        let at = c.showing.origin
        w.setFrame(NSRect(x: frame.minX, y: frame.minY - 300, width: frame.width + 400, height: frame.height + 300), display: true)
        // at once: the board under all the view shows, no edge, and the view where it was; at rest, the board exactly
        let when = "the window grown at the bottom right at \(Int(zoom * 100)) %", grid = d.wc.grid
        // AppKit puts the view on whole pixels, 4 pt apart at 25 % on 1x, where the board's edge may fall between two
        let px = 1 / (w.backingScaleFactor * sv.magnification) + 0.01
        if !c.bounds.insetBy(dx: -px, dy: -px).contains(c.showing) { finish(name, "\(when): the view shows \(c.showing) past \(c.bounds)") }
        if !grid.paperFrame.insetBy(dx: -0.5, dy: -0.5).contains(grid.convert(clip.bounds, from: clip)) { finish(name, "\(when): the edge shows") }
        if abs(c.showing.minX - at.x) > px || abs(c.showing.minY - at.y) > px { finish(name, "\(when): the view moved from \(at) to \(c.showing.origin)") }
        d.later(0.3) {
          bounded(when)
          w.setFrame(frame, display: true)
          d.later(0.3, next)
        }
      }
    }
    // an animated zoom out to the whole document, then two-finger double taps, to 150 % and back, each about the finger
    d.wc.place(origin: corner.origin, zoom: 1)
    d.later(0.3) {
      NSAnimationContext.runAnimationGroup { _ in sv.animator().magnify(toFit: clip.convert(c.bounds, from: c)) }
      d.later(0.8) {
        shot(d, "whole-board")
        bounded("after an animated zoom to the whole board")
        d.wc.place(origin: NSPoint(x: corner.minX + 300, y: corner.minY + 200), zoom: 1)
        d.later(0.3) { tap(to: 1.5) { tap(to: 1, then: pinches) } }
      }
    }
    func tap(to zoom: CGFloat, then next: @escaping () -> Void) {
      let p = clip.convert(NSPoint(x: clip.bounds.midX + 100, y: clip.bounds.midY + 50), to: nil), held = c.convert(p, from: nil)
      let e = gestureEvent(22, at: p, in: d.window)
      if e.type != .smartMagnify { finish(name, "the double tap's event is of type \(e.type.rawValue)") }
      sv.smartMagnify(with: e)
      d.later(0.8) {
        if abs(sv.magnification - zoom) > 0.001 { finish(name, "a double tap zoomed to \(sv.magnification), not \(zoom)") }
        let under = c.convert(p, from: nil), slip = hypot(under.x - held.x, under.y - held.y) * zoom
        if slip > 2 { finish(name, "a double tap to \(zoom) moved the board \(slip) pt from under the finger") }
        bounded("after a double tap to \(zoom)")
        next()
      }
    }
    func pinches() {
      // over the cards, then at the board's top left
      func both(_ where: String, from origin: NSPoint, atEdge: Bool, then next: @escaping () -> Void) {
        d.wc.place(origin: origin, zoom: 2)
        d.later(0.3) {
          let p = clip.convert(NSPoint(x: clip.bounds.minX + 20, y: clip.bounds.minY + 20), to: nil)
          pinch(Array(repeating: -0.3, count: 8), at: p, atEdge: atEdge) {
            bounded("after a pinch out \(`where`)")
            let out = sv.magnification
            pinch(Array(repeating: 0.06, count: 20), at: p, atEdge: atEdge) {
              if sv.magnification < out * 1.5 { finish(name, "a pinch in \(`where`) from \(out) zoomed to \(sv.magnification)") }
              bounded("after a pinch back in \(`where`)")
              next()
            }
          }
        }
      }
      both("over the cards", from: NSPoint(x: -300, y: -200), atEdge: false) {
        both("at the top left", from: corner.origin, atEdge: true) { heldLive { grow(1) { grow(0.25, then: then) } } }
      }
    }
  }
}

extension SelfTest {
  /// With -BreezyShots <dir>, a capture of the window as `step`.png there.
  static func shot(_ d: Driver, _ step: String) {
    guard let shots = UserDefaults.standard.string(forKey: "BreezyShots") else { return }
    try? d.image().representation(using: .png, properties: [:])?.write(to: URL(fileURLWithPath: shots).appendingPathComponent("\(step).png"))
  }
}

/// Sends synthetic events to the list in a board window.
@MainActor private struct BoardsDriver {
  let window: NSWindow, list: BoardsViewController, outline: NSOutlineView

  init(_ d: Driver) {
    d.wc.listShown = true
    window = d.window
    list = d.wc.list
    outline = list.outline
    window.layoutIfNeeded()
    // as if the app were in front: the list edits a name only in the key window, and there is none on a locked screen
    // through the method, not a subclass set on the window: that drops the one KVO gave it, and AppKit throws as another
    // window becomes main
    let boards = window, selector = #selector(getter: NSWindow.isKeyWindow), method = class_getInstanceMethod(NSWindow.self, selector)!
    let original = unsafeBitCast(method_getImplementation(method), to: (@convention(c) (AnyObject, Selector) -> Bool).self)
    method_setImplementation(method, imp_implementationWithBlock({ $0 === boards || original($0, selector) } as @convention(block) (AnyObject) -> Bool))
  }

  private static func views(in v: NSView) -> [NSView] { [v] + v.subviews.flatMap(views) }

  func editing() -> Bool { (window.firstResponder as? NSTextView)?.isFieldEditor == true }

  func row(_ board: String) -> Int {
    (0..<outline.numberOfRows).first { (outline.item(atRow: $0) as? BoardsViewController.Row)?.board?.id == board } ?? -1
  }

  /// Through the app's queue, as AppKit reads the event it is handling.
  func click(_ board: String, times: Int = 1) {
    let p = outline.convert(NSPoint(x: outline.bounds.midX, y: outline.rect(ofRow: row(board)).midY), to: nil)
    for i in 1...times {
      for type in [NSEvent.EventType.leftMouseDown, .leftMouseUp] {
        NSApp.postEvent(NSEvent.mouseEvent(with: type, location: p, modifierFlags: [], timestamp: ProcessInfo.processInfo.systemUptime,
          windowNumber: window.windowNumber, context: nil, eventNumber: 0, clickCount: i, pressure: 1)!, atStart: false)
      }
    }
  }

  func stroke(_ chars: String, _ code: UInt16) {
    window.sendEvent(NSEvent.keyEvent(with: .keyDown, location: .zero, modifierFlags: [], timestamp: ProcessInfo.processInfo.systemUptime,
      windowNumber: window.windowNumber, context: nil, characters: chars, charactersIgnoringModifiers: chars, isARepeat: false, keyCode: code)!)
  }

  func enter(_ text: String) { (window.firstResponder as? NSTextView)?.insertText(text, replacementRange: NSRange(location: NSNotFound, length: 0)) }

  /// The button whose image is described as `button`.
  func press(_ button: String) {
    Self.views(in: list.view).lazy.compactMap { $0 as? NSButton }.first { $0.image?.accessibilityDescription == button }!.performClick(nil)
  }
}

/// Sends synthetic events to a board window; points are world coordinates.
final class Driver {
  let wc: BoardWindowController
  var canvas: CanvasView { wc.canvas }
  var model: BoardModel { wc.canvas.model }
  var board: Board { model.board }
  var window: NSWindow { wc.window! }

  init(_ wc: BoardWindowController) {
    self.wc = wc
  }

  func point(_ p: NSPoint) -> NSPoint {
    canvas.convert(p, to: nil)
  }

  func mouse(_ type: NSEvent.EventType, _ p: NSPoint, clicks: Int = 1, mods: NSEvent.ModifierFlags = []) {
    window.sendEvent(event(type, p, clicks: clicks, mods: mods))
  }

  func event(_ type: NSEvent.EventType, _ p: NSPoint, clicks: Int = 1, mods: NSEvent.ModifierFlags = []) -> NSEvent {
    NSEvent.mouseEvent(
      with: type, location: point(p), modifierFlags: mods, timestamp: ProcessInfo.processInfo.systemUptime,
      windowNumber: window.windowNumber, context: nil, eventNumber: 0, clickCount: clicks, pressure: 1)!
  }

  func click(_ p: NSPoint, clicks: Int = 1, mods: NSEvent.ModifierFlags = []) {
    mouse(.leftMouseDown, p, clicks: clicks, mods: mods)
    mouse(.leftMouseUp, p, clicks: clicks, mods: mods)
  }

  /// A click in an editor, whose text view waits for the mouse-up in the app's queue before it returns from the press.
  func clickInText(_ p: NSPoint) {
    NSApp.postEvent(event(.leftMouseUp, p), atStart: true)
    mouse(.leftMouseDown, p)
    // still there if the press reached no text view
    if let up = NSApp.nextEvent(matching: .leftMouseUp, until: nil, inMode: .eventTracking, dequeue: true) { window.sendEvent(up) }
  }

  func doubleClick(_ p: NSPoint) {
    click(p)
    click(p, clicks: 2)
  }

  func drag(from a: NSPoint, to b: NSPoint, mods: NSEvent.ModifierFlags = []) {
    mouse(.leftMouseDown, a, mods: mods)
    for i in 1...10 {
      let t = CGFloat(i) / 10
      mouse(.leftMouseDragged, NSPoint(x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t), mods: mods)
    }
    mouse(.leftMouseUp, b, mods: mods)
  }

  /// A key press; with ⌘ it sends the action of the menu item with that key equivalent along the
  /// window's responder chain, as AppKit does for the key window (there is none on a locked screen).
  func key(_ chars: String, code: UInt16, mods: NSEvent.ModifierFlags = []) {
    if mods.contains(.command) {
      guard let item = menuItem(chars, mods, in: NSApp.mainMenu!), let action = item.action else { return }
      _ = window.firstResponder?.tryToPerform(action, with: item)
      return
    }
    let e = NSEvent.keyEvent(
      with: .keyDown, location: .zero, modifierFlags: mods, timestamp: ProcessInfo.processInfo.systemUptime,
      windowNumber: window.windowNumber, context: nil, characters: chars, charactersIgnoringModifiers: chars,
      isARepeat: false, keyCode: code)!
    window.sendEvent(e)
  }

  private func menuItem(_ key: String, _ mods: NSEvent.ModifierFlags, in menu: NSMenu) -> NSMenuItem? {
    for item in menu.items {
      if let sub = item.submenu, let found = menuItem(key, mods, in: sub) { return found }
      if item.keyEquivalent == key && item.keyEquivalentModifierMask == mods { return item }
    }
    return nil
  }

  /// Whether the menu item with that key equivalent is enabled, as whoever on the responder chain would take it says.
  func enabled(_ chars: String, mods: NSEvent.ModifierFlags) -> Bool {
    guard let item = menuItem(chars, mods, in: NSApp.mainMenu!), let action = item.action else { return false }
    var r = window.firstResponder
    while let x = r, !x.responds(to: action) { r = x.nextResponder }
    return (r as? NSMenuItemValidation)?.validateMenuItem(item) ?? (r as? NSUserInterfaceValidations)?.validateUserInterfaceItem(item) ?? false
  }

  /// What Edit's Undo and Redo read with this window in front, "-" for one that is off.
  func undoes() -> [String] {
    [NSEvent.ModifierFlags.command, [.command, .shift]].map { enabled("z", mods: $0) ? menuItem("z", $0, in: NSApp.mainMenu!)!.title : "-" }
  }

  /// Types into whatever text view or field editor has focus.
  func type(_ text: String) {
    (window.firstResponder as? NSTextView)?.insertText(text, replacementRange: NSRange(location: NSNotFound, length: 0))
  }

  func image() -> NSBitmapImageRep {
    NSBitmapImageRep(cgImage: DebugLaunch.image(of: window)!)
  }

  /// The pixels that differ visibly between two captures in `rect` of the canvas; text blended onto
  /// a transparent layer rather than the card differs by less.
  func differing(_ a: NSBitmapImageRep, _ b: NSBitmapImageRep, in rect: NSRect, by limit: CGFloat = 0.1) -> Int {
    let w = canvas.convert(rect, to: nil), scale = CGFloat(a.pixelsWide) / window.frame.width
    var n = 0
    for y in Int((window.frame.height - w.maxY) * scale)..<Int((window.frame.height - w.minY) * scale) {
      for x in Int(w.minX * scale)..<Int(w.maxX * scale) {
        let p = a.colorAt(x: x, y: y)!, q = b.colorAt(x: x, y: y)!
        if max(abs(p.redComponent - q.redComponent), abs(p.greenComponent - q.greenComponent), abs(p.blueComponent - q.blueComponent)) > limit { n += 1 }
      }
    }
    return n
  }

  /// Runs `step` after the run loop has had `delay` seconds, for work AppKit finishes asynchronously.
  func later(_ delay: Double = 0.3, _ step: @escaping () -> Void) {
    DispatchQueue.main.asyncAfter(deadline: .now() + delay, execute: step)
  }
}

extension SelfTest {
  /// The recording keeps frames while the view moves and one after it rests: for a zoom on the app's spring, for one
  /// AppKit animates, as a two-finger double tap's, and for a resize; in points, whatever the display's scale.
  @MainActor fileprivate static func frames(_ d: Driver) {
    let name = "frames"
    let sv = d.wc.scrollView
    let rows: @MainActor () -> [[Double?]] = { d.canvas.core.flight.recording().frames?.rows ?? [] }
    let field = { (f: String) in Flight.frameFields.firstIndex(of: f)! }
    @MainActor func zoomsChanged(since n: Int) -> Bool { Set(rows().dropFirst(n).compactMap { $0[field("zoom")] }).count > 2 }
    @MainActor func restedLast() -> Bool {
      let r = rows().suffix(2).map { $0[field("zoom")] }
      return r.count == 2 && r[0] == r[1]
    }
    // the board's opening keeps the board as it was placed and nothing from before: a row of the window's first
    // layout, half a millisecond before the fit's, was a frame nothing showed, and read as a flicker of the zoom
    let opened = rows()
    if let last = opened.last, opened.contains(where: { r in ["zoom", "camX", "camY"].contains { r[field($0)] != last[field($0)] } }) {
      finish(name, "the board's opening kept \(opened.count) frames, not all as it was placed")
    }
    sv.springMagnification(to: 0.5, centeredAt: sv.contentView.bounds.center)
    // a move no input made is kept as it comes, with no display link of the recorder's: one cost a quarter of the
    // bench's zoom CPU on an empty board, 297 ms against 239
    d.later(0.1) { if sv.frames?.linked == true { finish(name, "a zoom no input made ran the recorder's display link") } }
    d.later(1.2) {
      if !zoomsChanged(since: 0) { finish(name, "a spring's zoom kept \(rows().count) frames") }
      if !restedLast() { finish(name, "no frame after the spring rested") }
      let ts = rows().map { $0[0]! }
      if ts != ts.sorted() { finish(name, "frames out of order") }
      let n = rows().count
      NSAnimationContext.runAnimationGroup { c in
        c.duration = 0.3
        sv.animator().magnification = 1
      }
      d.later(1.0) {
        if !zoomsChanged(since: n) { finish(name, "an animated zoom, as a two-finger double tap makes, kept no frames") }
        let m = rows().count
        d.window.setContentSize(NSSize(width: 1000, height: 700))
        d.later(0.5) {
          guard let last = rows().last, rows().count > m else { finish(name, "a resize kept no frame") }
          let w = sv.contentView.frame.width
          if last[field("knobHAt")] == nil || last[field("knobVAt")] == nil { finish(name, "no knob places in the frames") }
          if abs((last[field("viewW")] ?? 0) - w) > 0.5 { finish(name, "frames are in points at a backing scale of \(d.window.backingScaleFactor): viewW \(last[field("viewW")] ?? -1), the view \(w) pt") }
          finish(name, nil)
        }
      }
    }
  }
}

extension SelfTest {
  /// An event the app takes from its queue reaches the recording though nothing dispatches it, as NSScrollView takes a
  /// pinch's later events itself, past monitors and sendEvent: the owner's fast pinches on 2026-11-14 lost their ends so.
  @MainActor fileprivate static func takenEvents(_ d: Driver) {
    let name = "taken-events"
    // in front, as the window server routes a posted scroll to the window under the cursor
    NSApp.activate(ignoringOtherApps: true)
    d.window.orderFrontRegardless()
    d.later(0.5) {
      let p = d.window.convertPoint(toScreen: NSPoint(x: d.window.frame.width / 2, y: d.window.frame.height / 2))
      guard let ev = CGEvent(scrollWheelEvent2Source: nil, units: .pixel, wheelCount: 2, wheel1: -40, wheel2: 0, wheel3: 0) else {
        finish(name, "no scroll event made")
      }
      ev.location = CGPoint(x: p.x, y: (NSScreen.screens.first?.frame.maxY ?? 0) - p.y)
      // through the window server, which gives it its window; taken here before the run loop can dispatch it. Posting
      // needs Accessibility for the app that runs the check.
      CGWarpMouseCursorPosition(ev.location)
      ev.post(tap: .cghidEventTap)
      guard let taken = NSApp.nextEvent(matching: .scrollWheel, until: Date(timeIntervalSinceNow: 2), inMode: .eventTracking, dequeue: true) else {
        finish(name, "the posted scroll never came off the queue: active \(NSApp.isActive), key \(d.window.isKeyWindow)")
      }
      if taken.window !== d.window { finish(name, "the scroll came off the queue for \(taken.window.map { "window \($0.windowNumber)" } ?? "no window"), not \(d.window.windowNumber)") }
      d.later(0.5) {
        let dy = Flight.frameFields.firstIndex(of: "wheelDY")!
        let rows = d.canvas.core.flight.recording().frames?.rows ?? []
        finish(name, rows.contains { ($0[dy] ?? 0) != 0 } ? nil : "a scroll taken from the queue never reached the recording: \(rows.count) frames")
      }
    }
  }
}

extension SelfTest {
  /// The name at another's pointer is hidden while they write in a card, as it covered what they write; the arrow stays,
  /// and a pointer only moving keeps its name. A card just opened is held with its caret, so that others hide ours before
  /// anything is typed.
  @MainActor fileprivate static func pointerName(_ d: Driver) {
    let name = "pointer-name"
    let writer = Person(device: "AA", name: "Ida"), pointer = Person(device: "BB", name: "Eder")
    /// Whether each cursor's arrow and its name are drawn.
    func shown() -> [String: [Bool]] {
      Dictionary(uniqueKeysWithValues: (d.canvas.presenceView.layer?.sublayers ?? []).compactMap { l in
        (l.sublayers?.last as? CATextLayer).map { (($0.string as! NSAttributedString).string, [!l.isHidden, !$0.isHidden]) }
      })
    }
    func check(_ writing: Bool, _ when: String) {
      let want = [writer.name: [true, !writing], pointer.name: [true, true]]
      if shown() != want { finish(name, "\(when), the arrows and names shown are \(shown()), want \(want)") }
    }
    d.canvas.presence.cursors = [.init(key: "w", person: writer, x: 40, y: 40), .init(key: "p", person: pointer, x: 90, y: 90)]
    check(false, "with two pointers moving")
    d.canvas.presence.carets = [.init(key: "w", person: writer, caret: Caret(id: "a", back: false, at: 1))]
    check(true, "as one writes")
    d.canvas.presence.carets = []
    check(false, "once they are done")
    var sent: [Caret?] = []
    d.canvas.hold = { _ in sent.append(d.canvas.caret()) }
    d.canvas.beginEdit("a")
    let want = [Caret(id: "a", back: false, at: 4)]
    finish(name, sent == want ? nil : "a card opened is held with \(sent), want \(want)")
  }
}

extension SelfTest {
  /// The owner's pinch in past 200 %, as the reference app recorded it, replayed: it zooms about where the fingers were,
  /// as AppKit zooms about the cursor, and the recording keeps where they were, as a replayed event's place is on screen.
  @MainActor fileprivate static func replay(_ d: Driver) {
    let name = "replay"
    let fixture = URL(fileURLWithPath: #filePath).deletingLastPathComponent().appendingPathComponent("../../ReferenceTests/pinch-in-past-max.json")
    guard let data = try? Data(contentsOf: fixture), let s = try? JSONDecoder().decode(Replay.Stroke.self, from: data) else { finish(name, "can’t read \(fixture.path)") }
    d.wc.resize(board: Replay.stage)
    // off the screen's origin, where a place on screen and in the window differ
    d.window.setFrameOrigin(NSPoint(x: 120, y: 40))
    // where a replay left it, far from the pinch
    CGWarpMouseCursorPosition(CGPoint(x: 5, y: 5))
    d.later(0.5) {
      Replay.start(s, d.wc)
      Replay.play(s, d.wc) { n in
        if n != s.raw.count { finish(name, "handed \(n) of \(s.raw.count) events") }
        Replay.rested(d.canvas.core.flight, within: 10) { rested in
          if !rested { finish(name, "the view never rested") }
          let rows = d.canvas.core.flight.recording().frames?.rows ?? []
          let f = { (k: String) in Flight.frameFields.firstIndex(of: k)! }
          let pinch = rows.filter { ($0[f("magnify")] ?? 0) != 0 }
          guard let first = pinch.first, let last = rows.last else { finish(name, "no pinch in \(rows.count) frames") }
          if abs((last[f("zoom")] ?? 0) - 2) > 0.001 { finish(name, "rested at \(last[f("zoom")] ?? 0), not 2") }
          // the board point under the fingers, which a pinch about them keeps
          let under = { (r: [Double?]) in NSPoint(x: r[f("camX")]! + r[f("px")]! / r[f("zoom")]!, y: r[f("camY")]! + r[f("py")]! / r[f("zoom")]!) }
          let p0 = under(first)
          let drift = pinch.map { r in max(abs(under(r).x - p0.x), abs(under(r).y - p0.y)) }.max() ?? 0
          if drift > 3 { finish(name, "the board point under the fingers moved \(Int(drift)) pt as it pinched") }
          // a view that never rests, as the bounded board's that resized with its scrollers every 125 ms: once its ring
          // is full a recording keeps as many frames however many come
          let busy = Flight(frameSeconds: 0.5), values = [Double?](repeating: 0, count: Flight.frameFields.count - 1)
          let moving = Timer.scheduledTimer(withTimeInterval: 0.05, repeats: true) { _ in busy.frame(values) }
          Replay.rested(busy, within: 2) { rested in
            moving.invalidate()
            finish(name, rested ? "a view still moving read as rested" : nil)
          }
        }
      }
    }
  }
}

extension SelfTest {
  /// The recording marks a pinch's begin though its next event comes in the same frame, and a two-finger double tap as a
  /// gesture of one event, as the reference app does: from the owner's strokes, a pinch's first four events and a double
  /// tap's. Without either, the rules over frames found no start to align a stroke with the reference's at.
  @MainActor fileprivate static func gestureMarks(_ d: Driver) {
    let name = "gesture-marks"
    let url = URL(fileURLWithPath: #filePath).deletingLastPathComponent().appendingPathComponent("../../scripts/selftest/gesture-marks.json")
    struct Events: Decodable { let pinch: [String]; let doubleTap: String }
    guard let data = try? Data(contentsOf: url), let events = try? JSONDecoder().decode(Events.self, from: data), let frames = d.wc.scrollView.frames else {
      finish(name, "can’t read \(url.path)")
    }
    let event = { (s: String) in Data(base64Encoded: s).flatMap { CGEvent(withDataAllocator: nil, data: $0 as CFData) }.flatMap { NSEvent(cgEvent: $0) } }
    let gestures = { () -> [Double] in
      let g = Flight.frameFields.firstIndex(of: "gesture")!
      return (d.canvas.core.flight.recording().frames?.rows ?? []).compactMap { $0[g] ?? nil }
    }
    // all in one frame, as a fast pinch's come
    for s in events.pinch { event(s).map(frames.observe) }
    d.later(0.3) {
      if !gestures().contains(1) { finish(name, "no frame marks the pinch's begin: \(gestures())") }
      let n = gestures().count
      event(events.doubleTap).map(frames.observe)
      d.later(0.3) {
        if !gestures().dropFirst(n).contains(3) { finish(name, "no frame marks the double tap: \(gestures().dropFirst(n))") }
        // a scroll that may begin and never does, as the owner's pinch-in-past-max-5 ended: the view is still
        event(events.pinch[0]).map(frames.observe)
        d.later(1.0) {
          let m = gestures().count
          d.later(0.5) {
            finish(name, gestures().count == m ? nil : "a scroll that never began kept \(gestures().count - m) frames in half a second of a still view")
          }
        }
      }
    }
  }
}

extension SelfTest {
  /// Zoomed out to where the board once took in all it showed, with scrollers that take room as this Mac's do, the view comes
  /// to rest: replayed pinches left it resizing with its scrollers every 125 ms for good, its board sized each time
  /// for the view's other size.
  @MainActor fileprivate static func boundedRests(_ d: Driver) {
    let name = "bounded-rests"
    let sv = d.wc.scrollView
    sv.scrollerStyle = .legacy
    d.wc.place(origin: d.canvas.bounds.origin, zoom: 0.28)
    let sizes = { () -> [[Double?]] in
      let f = Flight.frameFields, rows = d.canvas.core.flight.recording().frames?.rows ?? []
      return rows.map { r in ["viewW", "viewH", "boardW", "boardH"].map { r[f.firstIndex(of: $0)!] } }
    }
    d.later(1.5) {
      let n = sizes().count
      d.later(1.0) {
        let since = Array(sizes().dropFirst(n))
        finish(name, Set(since.map { "\($0)" }).count > 1 ? "the view and board kept resizing at rest: \(since.count) frames in a second, \(Set(since.map { "\($0)" }).sorted().joined(separator: " / "))" : nil)
      }
    }
  }
}

private extension NSRect {
  var center: NSPoint { NSPoint(x: midX, y: midY) }
}

extension SelfTest {
  /// Nothing on the board cross-fades as its cards change: a card added, turned and back, and deleted, none animates the
  /// cards' host layer, as AppKit's implicit actions did, fading the whole board in from its last frame (5c41379). The
  /// frames keep it, and -BreezyRecordingOut <json> keeps them, for the plant's fixture (scripts/test/mac-plants.test.ts).
  @MainActor fileprivate static func fades(_ d: Driver) {
    let name = "fades", c = d.canvas
    let steps: [(String, () -> Void)] = [
      ("adding a card", { d.model.perform("New") { $0.cards.append(Card(id: "new", x: 0, y: 240, w: 240, text: "New")) } }),
      ("turning a card", { c.turn("a") }),
      ("turning it back", { c.turn(nil) }),
      ("deleting a card", { d.model.perform("Delete") { $0.cards.removeAll { $0.id == "b" } } }),
    ]
    func run(_ i: Int) {
      guard i < steps.count else { return done() }
      steps[i].1()
      d.later(0.8) { run(i + 1) }
    }
    func done() {
      let r = c.core.flight.recording(), f = Flight.frameFields, k = f.firstIndex(of: "fading")!
      if let out = UserDefaults.standard.string(forKey: "BreezyRecordingOut") {
        try? JSONEncoder().encode(r).write(to: URL(fileURLWithPath: out))
      }
      let rows = r.frames?.rows ?? []
      if rows.count < steps.count { finish(name, "the frames kept \(rows.count) rows over \(steps.count) changes to the cards") }
      let fading = rows.filter { ($0[k] ?? 0) > 0 }
      if !fading.isEmpty { finish(name, "the cards' host layer animated in \(fading.count) of \(rows.count) frames: the board cross-faded") }
      finish(name, nil)
    }
    d.later(0.5) { run(0) }
  }
}

extension SelfTest {
  /// The others' badges in the toolbar as drawn (#591): each a whole circle with its initial in the middle, its person's
  /// name read with it by VoiceOver, and nothing left of them once all have gone; New Lane beside them stays where it is.
  fileprivate static func people(_ d: Driver) {
    let name = "people"
    skipUnlessVisible(name, d)
    // one of the palette's colours each
    let all = ["Hana", "Ida", "Eder"].enumerated().map { Person(device: Base64URL.encode(Data([UInt8($0.offset)])), name: $0.element) }
    let scale = d.window.backingScaleFactor
    /// The toolbar right of the title.
    func bar() -> (w: Int, h: Int, at: (Int, Int) -> [CGFloat]) {
      let image = d.image(), left = image.pixelsWide / 2
      let h = Int((d.window.frame.height - d.window.contentLayoutRect.height) * scale)
      return (image.pixelsWide - left, h, { x, y in
        let c = image.colorAt(x: left + x, y: y)!
        return [c.redComponent, c.greenComponent, c.blueComponent]
      })
    }
    let before = bar()
    /// The columns New Lane is in.
    let newLane = before.w - Int(64 * scale)..<before.w
    /// The pixels in `columns` that differ from before by more than `limit`, and by how much at most.
    func changed(_ b: (w: Int, h: Int, at: (Int, Int) -> [CGFloat]), in columns: Range<Int>, by limit: CGFloat) -> (count: Int, most: CGFloat) {
      let by = columns.flatMap { x in (0..<b.h).map { y in zip(before.at(x, y), b.at(x, y)).map { abs($0 - $1) }.max()! } }
      return (by.filter { $0 > limit }.count, by.max()!)
    }
    func checkNewLane(_ b: (w: Int, h: Int, at: (Int, Int) -> [CGFloat]), _ n: Int) {
      // moved, its lines and letters differ by far more than another shade of its glass does
      let c = changed(b, in: newLane, by: 0.1)
      if c.count > 0 { finish(name, "New Lane moved with \(n) others: \(c.count) pixels there differ, by up to \(c.most)") }
    }
    /// The texts VoiceOver finds in the window, each with its help; macOS 26 has the item's own label among them.
    func texts(_ element: Any) -> [(text: String, help: String)] {
      // what the empty board says is no one's name
      if element is BeginView { return [] }
      let e = element as AnyObject
      let text = (element as? NSAccessibilityProtocol)?.accessibilityValue() as? String ?? (e.accessibilityLabel?() ?? nil) ?? ""
      let own = (e.accessibilityRole?() ?? nil) == .staticText ? [(text, (e.accessibilityHelp?() ?? nil) ?? "")] : []
      return own + ((e.accessibilityChildren?() ?? nil) ?? []).flatMap(texts)
    }
    func checkTexts(_ n: Int) {
      let found = texts(d.window), names = all.prefix(n).map(\.name)
      if found.contains(where: { $0.text.isEmpty }) { finish(name, "with \(n) others VoiceOver finds a text without a name among \(found)") }
      // a badge's help is its person's name
      let read = found.filter { n == 0 || $0.text != "People" }.map(\.help)
      if read != names { finish(name, "with \(n) others VoiceOver reads the names \(read), want \(names)") }
    }
    func check(_ n: Int) {
      checkTexts(n)
      let b = bar()
      checkNewLane(b, n)
      // only the badges have colour: each column's first and last coloured row, and the rows between without, its initial's
      func colour(_ x: Int, _ y: Int) -> CGFloat { let c = b.at(x, y); return c.max()! - c.min()! }
      let columns = (0..<b.w).map { x in
        let rows = (0..<b.h).filter { colour(x, $0) > 0.2 }
        return rows.isEmpty ? nil : (rows.first!, rows.last!, Set(rows.first!...rows.last!).subtracting(rows), x)
      }
      let badges = columns.split { $0 == nil }.map { $0.map { $0! } }
      if badges.count != n { finish(name, "\(badges.count) badges for \(n) others") }
      for columns in badges {
        let top = columns.map(\.0).min()!, bottom = columns.map(\.1).max()!, w = CGFloat(columns.count) / scale, h = CGFloat(bottom - top + 1) / scale
        if abs(w - 22) > 1 || abs(h - 22) > 1 { finish(name, "with \(n) others a badge is \(w) × \(h) pt, want 22 × 22") }
        // a circle fills π/4 of 22 × 22 pt. An edge pixel counts for as much as it is coloured: counted whole, at one
        // pixel a point, a circle's edge is off by more than a cut side
        let full = columns.flatMap { c in (c.0...c.1).map { colour(c.3, $0) } }.max()!
        let area = (columns.first!.3 - 1...columns.last!.3 + 1).reduce(CGFloat(0)) { sum, x in
          let shares = (top - 1...bottom + 1).map { min(colour(x, $0) / full, 1) }
          // the initial lies between the whole pixels
          let whole = shares.indices.filter { shares[$0] > 0.9 }
          return sum + shares.indices.reduce(0) { n, y in n + (y > whole.first ?? .max && y < whole.last ?? 0 ? 1 : shares[y]) }
        }
        let fill = area / (22 * scale) / (22 * scale)
        if abs(fill - .pi / 4) > 0.05 { finish(name, "with \(n) others a badge fills \(fill) of 22 × 22 pt, want a circle's 0.785") }
        let rows = columns.flatMap(\.2), across = columns.indices.filter { !columns[$0].2.isEmpty }
        guard let first = rows.min(), let last = rows.max() else { finish(name, "a badge has no initial") }
        let dx = CGFloat(across.first! + across.last! - columns.count + 1) / 2 / scale, dy = CGFloat(first + last - top - bottom) / 2 / scale
        if abs(dx) > 1.5 || abs(dy) > 1.5 { finish(name, "with \(n) others an initial is \(dx), \(dy) pt off its badge's middle") }
      }
    }
    checkTexts(0)
    d.wc.showPeople([all[0]])
    d.later(1) {
      check(1)
      d.wc.showPeople(all)
      d.later(1) {
        check(3)
        d.wc.showPeople([])
        d.later(1) {
          checkTexts(0)
          let b = bar()
          checkNewLane(b, 0)
          let left = changed(b, in: 0..<newLane.lowerBound, by: 0.02)
          finish(name, left.count == 0 ? nil : "\(left.count) pixels of the toolbar are not as before anyone came, by up to \(left.most)")
        }
      }
    }
  }
}

extension SelfTest {
  /// The card one writes in stays where it is in the window, with its editor, as another adds lines to the card above
  /// it, takes them out, adds and saves them, and deletes that card (#681), near the window's lower edge: the view goes with it, as on the web,
  /// also with the window out of sight, which holds no card's layer.
  @MainActor fileprivate static func otherAbove(_ d: Driver) {
    let name = "other-above"
    guard let id = (d.wc.document as? BoardDocument)?.boardID, let group = Library.shared.spaces.group(of: id) else { finish(name, "no store") }
    d.wc.place(origin: NSPoint(x: -40, y: 216 - d.canvas.visibleRect.height), zoom: 1)
    d.canvas.beginEdit("b")
    d.type(" mine")
    /// The editor's corner in the window, and where the canvas draws its card.
    func at() -> [CGFloat] {
      guard let tv = d.canvas.editing?.view, let c = d.canvas.shown.card("b") else { finish(name, "the edit ended") }
      let e = tv.convert(tv.bounds.origin, to: nil), r = d.point(d.canvas.doc(d.canvas.drawnRect(c)).origin)
      return [e.x, e.y, r.x, r.y]
    }
    let theirs = "A\n1\n2\n3\n4\n5", other = Person(device: "AA", name: "Ida")
    var steps: [(what: String, lower: Double, change: () -> Void)] = [
      ("adds five lines above", 120, { d.canvas.presence.overlay = ["a": ["text": .string(theirs)]] }),
      ("takes them out", 0, { d.canvas.presence.overlay = [:] }),
      ("adds them again out of sight", 120, { d.canvas.presence.overlay = ["a": ["text": .string(theirs)]] }),
      ("saves them", 120, {
        elsewhere(group, id) { group.store.apply(["a": .fields(["text": .string(theirs)])]) }
        d.canvas.presence = CanvasPresence()
      }),
      ("deletes the card above", -72, { elsewhere(group, id) { group.store.apply(["a": .deleted("card")]) } }),
    ]
    d.later(0.6) {
      MainActor.assumeIsolated {
        let was = at(), y = d.canvas.shown.card("b")!.y
        if !d.canvas.visibleRect.contains(d.canvas.editing!.view.frame) { finish(name, "the editor is out of sight before any change") }
        d.canvas.presence.taken = ["a": other]
        func next() {
          guard !steps.isEmpty else { finish(name, d.canvas.editing?.view.string == "B mine" ? nil : "the text is \(d.canvas.editing?.view.string ?? "gone")") }
          let (what, lower, change) = steps.removeFirst()
          /// Where the layers of the card and of the one below it show now, mid-spring too.
          func drawn() -> [CGFloat] {
            ["b", "c"].flatMap { i in d.canvas.cardLayers[i].map { l in d.point((l.presentation() ?? l).position) }.map { [$0.x, $0.y] } ?? [] }
          }
          let away = what.hasSuffix("out of sight")
          if away { d.wc.window!.orderOut(nil) }
          d.later(away ? 0.6 : 0) {
            MainActor.assumeIsolated {
              if away && !d.canvas.cardLayers.isEmpty { finish(name, "the window out of sight holds its cards") }
              let layers = drawn()
              change()
              d.later(0.05) {
                if away { return d.wc.window!.makeKeyAndOrderFront(nil) }
                let now = drawn()
                if zip(layers, now).contains(where: { abs($0 - $1) > 1 }) { finish(name, "the other \(what): the cards' layers show at \(now) on their way, from \(layers)") }
              }
              d.later(0.8) {
                MainActor.assumeIsolated {
                  let now = at(), by = zip(was, now).map { abs($0 - $1) }.max()!, went = d.canvas.shown.card("b")!.y - y
                  if went != lower { finish(name, "the other \(what): the card is \(went) lower on the board, not \(lower)") }
                  if by > 1 { finish(name, "the other \(what): the editor and its card are at \(now) in the window, from \(was)") }
                  next()
                }
              }
            }
          }
        }
        next()
      }
    }
  }
}

extension SelfTest {
  /// Esc in the find field selects the card or lane Find shows; Done selects nothing, and with nothing found the
  /// selection stays. ⌘Z then works on the board.
  @MainActor fileprivate static func findEsc(_ d: Driver) {
    let name = "find-esc"
    let pasteboard = NSPasteboard(name: .find), kept = pasteboard.string(forType: .string)
    func done(_ failure: String?) -> Never {
      pasteboard.clearContents()
      if let kept { pasteboard.setString(kept, forType: .string) }
      finish(name, failure)
    }
    func button(_ v: NSView) -> NSButton? { (v as? NSButton).flatMap { $0.title == "Done" ? $0 : nil } ?? v.subviews.lazy.compactMap(button).first }
    // posted, so that it is the app's current event; ⇧ goes on as Return does, sent this way
    func enter(_ mods: NSEvent.ModifierFlags) {
      NSApp.postEvent(NSEvent.keyEvent(with: .keyDown, location: .zero, modifierFlags: mods, timestamp: ProcessInfo.processInfo.systemUptime,
        windowNumber: d.window.windowNumber, context: nil, characters: "\r", charactersIgnoringModifiers: "\r", isARepeat: false, keyCode: 36)!, atStart: false)
    }
    // what is typed, then ⌘G, Return (⏎), ⇧Return (⇧) or a change on the board (✎), how Find is closed, and what is then selected, "b" having been
    var ways: [(word: String, esc: Bool, selected: Set<String>)] = [
      ("needle", true, ["a"]), ("needle⌘G", true, ["c"]), ("needle", false, ["b"]), ("zzz", true, ["b"]), ("Shelf", true, ["l"]), ("Shelf", false, ["b"]), ("", true, ["b"]),
      // the finder goes on from where it was, the lane
      ("needle", true, ["c"]),
      ("needle⏎", true, ["e"]), ("needle⇧", true, ["a"]), ("needle⏎", false, ["b"]), ("needle✎", true, ["c"]),
    ]
    func next() {
      guard !ways.isEmpty else {
        d.key("\u{7f}", code: 51)
        if d.board.card("c") != nil { done("⌫ after Esc left the found card") }
        d.key("z", code: 6, mods: .command)
        if d.board.card("c") == nil { done("⌘Z brought back no card") }
        done(nil)
      }
      let (word, esc, selected) = ways.removeFirst()
      let what = "“\(word)”, \(esc ? "Esc" : "Done")"
      d.canvas.selection = ["b"]
      d.key("f", code: 3, mods: .command)
      d.later(0.5) {
        guard let field = d.window.firstResponder as? NSTextView else { done("\(what): ⌘F did not focus a find field") }
        field.selectAll(nil)
        let typed = String(word.prefix { $0.isLetter })
        let then = word.dropFirst(typed.count)
        if typed.isEmpty { field.delete(nil) } else { d.type(typed) }
        d.later(0.8) {
          switch then {
          case "⌘G": d.key("g", code: 5, mods: .command)
          case "⏎": enter([])
          case "⇧": enter(.shift)
          case "✎": d.model.perform("Colour") { $0.cards[1].color = 4 }
          default: break
          }
          d.later(0.5) {
            if esc { d.key("\u{1b}", code: 53) } else {
              guard let b = d.wc.scrollView.findBarView.flatMap(button) else { done("no Done in the find bar") }
              b.performClick(nil)
            }
            d.later(0.5) {
              if d.wc.scrollView.isFindBarVisible { done("\(what): Find is still open") }
              if d.canvas.selection != selected { done("\(what): \(d.canvas.selection) is selected, not \(selected)") }
              if let id = d.canvas.turned { done("\(what): \(id), which Find turned over, stays so") }
              next()
            }
          }
        }
      }
    }
    d.later(0.5) { next() }
  }
}

extension SelfTest {
  /// The sign in the toolbar for a server out of reach (F21): not as the board connects, there once the first request has
  /// failed, gone with the first answer, never on a board of this Mac alone; New Lane stays where it is. It counts what waits, and
  /// a click has it say that this is kept, until the server is back. The board, empty, says its name and how to begin
  /// once that first request is over, until a lane is on it. With
  /// -BreezyShots <dir> it captures both.
  @MainActor fileprivate static func offline(_ d: Driver) {
    let name = "offline"
    let space = HeldServer.space(), id = space.store.createBoard(title: "Shared", contents: Board())
    guard let wc = Library.shared.open(id), let window = wc.window else { finish(name, "the board does not open") }
    func item(_ w: NSWindow, _ id: NSToolbarItem.Identifier) -> NSToolbarItem? { w.toolbar?.items.first { $0.itemIdentifier == id } }
    /// What the sign tells VoiceOver; nil while there is none.
    func sign(_ w: NSWindow) -> String? {
      guard let i = item(w, .offline) else { finish(name, "the toolbar has no such item") }
      return i.isHidden ? nil : i.image?.accessibilityDescription ?? ""
    }
    /// What the board says of how to begin.
    func begins() -> [String] { wc.board!.begin.says }
    /// What the sign's popover says; nil while it is not open.
    func line() -> String? { wc.keptPopover.isShown ? wc.keptLine.stringValue : nil }
    func press() {
      guard let i = item(window, .offline), let action = i.action else { finish(name, "the sign takes no click") }
      NSApp.sendAction(action, to: i.target, from: i)
    }
    /// The toolbar's end, where New Lane is.
    func newLane() -> NSBitmapImageRep {
      let image = DebugLaunch.image(of: window)!, scale = window.backingScaleFactor
      let w = 64 * scale, h = (window.frame.height - window.contentLayoutRect.height) * scale
      return NSBitmapImageRep(cgImage: image.cropping(to: CGRect(x: CGFloat(image.width) - w, y: 0, width: w, height: h))!)
    }
    func moved(_ a: NSBitmapImageRep, _ b: NSBitmapImageRep) -> Bool {
      (0..<a.pixelsWide).contains { x in
        (0..<a.pixelsHigh).contains { y in
          let p = a.colorAt(x: x, y: y)!, q = b.colorAt(x: x, y: y)!
          // moved, its lines and letters differ by far more than another shade of its glass does
          return max(abs(p.redComponent - q.redComponent), abs(p.greenComponent - q.greenComponent), abs(p.blueComponent - q.blueComponent)) > 0.1
        }
      }
    }
    d.later(1) {
      MainActor.assumeIsolated {
        skipUnlessVisible(name, Driver(wc))
        if let s = sign(window) { finish(name, "“\(s)” shows as the board connects") }
        if !begins().isEmpty { finish(name, "a board being fetched says \(begins())") }
        let before = newLane()
        shot(Driver(wc), "connecting")
        if !HeldServer.release() { finish(name, "no sync was waiting") }
        d.later(1) {
          MainActor.assumeIsolated {
            let says = space.engine.status.lines().first
            if sign(window) == nil || sign(window) != says { finish(name, "the server out of reach, the sign says \(sign(window) ?? "nothing"), want \(says ?? "")") }
            if let s = sign(d.window) { finish(name, "a board of this Mac alone shows “\(s)”") }
            if moved(before, newLane()) { finish(name, "New Lane moved as the sign came") }
            shot(Driver(wc), "out-of-reach")
            let how = "Double-click for a card, or click New Lane"
            if begins() != ["Shared", how] { finish(name, "the empty board says \(begins())") }
            space.store.renameBoard(id, "Ours")
            if begins() != ["Ours", how] { finish(name, "renamed, the empty board says \(begins())") }
            wc.newLane(nil)
            if !begins().isEmpty { finish(name, "with a lane on it, the board says \(begins())") }
            wc.canvas.endEditing()
            if let l = line() { finish(name, "unasked, the sign says “\(l)”") }
            _ = space.store.createBoard(title: "Another")
            let counts = space.engine.status.lines().first
            if counts == says || sign(window) != counts { finish(name, "another board made, the sign says \(sign(window) ?? "nothing"), the status \(counts ?? ""), before \(says ?? "")") }
            let keyboard = window.firstResponder
            press()
            d.later(1) {
              MainActor.assumeIsolated {
                if line() != "Kept here, sent when the server is back" { finish(name, "clicked, the sign says \(line() ?? "nothing")") }
                if window.firstResponder !== keyboard { finish(name, "the click on the sign took the keyboard") }
                shot(Driver(wc), "kept")
                HeldServer.answers = true
                Library.shared.spaces.retryAll(changed: true)
                d.later(1) {
                  MainActor.assumeIsolated {
                    if let s = sign(window) { finish(name, "“\(s)” still shows with the server back, the status \(space.engine.status.state)") }
                    if let l = line() { finish(name, "with the server back, the sign still says “\(l)”") }
                    finish(name, moved(before, newLane()) ? "New Lane moved as the sign went" : nil)
                  }
                }
              }
            }
          }
        }
      }
    }
  }
}

extension SelfTest {
  /// ⌘Z after renaming a board in the list takes back the name and leaves the cards, ⇧⌘Z gives it again: of the board
  /// shown, of another, and with a card being written in a second window. A name someone else has given since stays, and
  /// ⌘Z then changes nothing else.
  @MainActor fileprivate static func renameUndo(_ d: Driver) {
    let name = "rename-undo", lib = Library.shared!, group = lib.spaces.local!, store = group.store, mine = d.wc.boardID!
    let list = BoardsDriver(d), card = store.board(mine).cards[0].id
    store.renameBoard(mine, "Mine")
    let other = store.createBoard(title: "Other")
    var b = d
    func names() -> [String] { [mine, other].map { store.title(of: $0) ?? "none" } }
    func check(_ what: String, _ want: [String], _ undoes: [String], colour: Int = 5) {
      if names() != want { finish(name, "\(what): the boards are \(names()), not \(want)") }
      if d.undoes() != undoes { finish(name, "\(what): Edit has \(d.undoes()), not \(undoes)") }
      if d.board.card(card)?.color != colour { finish(name, "\(what): the card has colour \(d.board.card(card)?.color ?? 0), not \(colour)") }
    }
    func undo() { d.key("z", code: 6, mods: .command) }
    func redo() { d.key("z", code: 6, mods: [.command, .shift]) }
    func rename(_ id: String, _ to: String) -> [@MainActor () -> Void] {
      [{ d.wc.list.rename(id, marked: false) }, { list.enter(to) }, { list.stroke("\r", 36) }]
    }
    var steps: [@MainActor () -> Void] = [{ d.model.perform("Colour") { $0.setColor([card], 5) } }]
    steps += rename(mine, "Plans")
    steps.append {
      check("renamed", ["Plans", "Other"], ["Undo Rename Board", "-"])
      undo()
      check("⌘Z", ["Mine", "Other"], ["Undo Colour", "Redo Rename Board"])
      if d.window.title != "Mine" { finish(name, "⌘Z left the title “\(d.window.title)”") }
      redo()
      check("⇧⌘Z", ["Plans", "Other"], ["Undo Rename Board", "-"])
    }
    steps += rename(other, "Away")
    steps.append {
      check("another renamed", ["Plans", "Away"], ["Undo Rename Board", "-"])
      undo()
      check("⌘Z on another’s name", ["Plans", "Other"], ["Undo Rename Board", "Redo Rename Board"])
      undo()
      undo()
      check("⌘Z three times", ["Mine", "Other"], ["-", "Redo Colour"], colour: 1)
      redo()
      redo()
    }
    // left as it was, it is no step
    steps += rename(mine, "Plans")
    steps.append {
      check("a name left alone", ["Plans", "Other"], ["Undo Rename Board", "Redo Rename Board"])
      elsewhere(group, mine) { store.renameBoard(mine, "Theirs") }
      undo()
      check("⌘Z on a name someone else changed", ["Theirs", "Other"], ["Undo Colour", "Redo Rename Board"])
      guard let wc = lib.open(mine, in: nil) else { finish(name, "no second window") }
      b = Driver(wc)
      b.canvas.beginEdit(card)
      b.type(" typed")
    }
    steps += rename(mine, "Beside")
    steps.append {
      check("renamed beside the writing", ["Beside", "Other"], ["Undo Rename Board", "-"])
      undo()
      check("⌘Z beside the writing", ["Theirs", "Other"], ["Undo Edit Card", "Redo Rename Board"])
      if d.board.card(card)?.text.hasSuffix(" typed") != true { finish(name, "⌘Z took back the writing: “\(d.board.card(card)?.text ?? "")”") }
      finish(name, nil)
    }
    func next(_ i: Int) { d.later(0.3) { MainActor.assumeIsolated { steps[i](); if i + 1 < steps.count { next(i + 1) } } } }
    next(0)
  }

  /// What is selected has its ring in grey in a window without the keys, whether another window or another app has them;
  /// what someone else holds keeps their colour there.
  @MainActor fileprivate static func inactiveRing(_ d: Driver) {
    let name = "inactive-ring"
    skipUnlessVisible(name, d)
    // a locked screen has no key window
    var key: NSWindow? = d.window
    let method = class_getInstanceMethod(NSWindow.self, #selector(getter: NSWindow.isKeyWindow))!
    method_setImplementation(method, imp_implementationWithBlock({ $0 === key } as @convention(block) (AnyObject) -> Bool))
    func goTo(_ w: NSWindow?) {
      let was = key
      key = w
      if let was { NotificationCenter.default.post(name: NSWindow.didResignKeyNotification, object: was) }
      if let w { NotificationCenter.default.post(name: NSWindow.didBecomeKeyNotification, object: w) }
    }
    let ida = Person(device: "AA", name: "Ida")
    func rings(_ o: Driver) -> [CGColor?] {
      o.canvas.laneViews["l"]?.updateLayer()
      return ["a", "b"].map { o.canvas.cardLayers[$0]?.sublayers?.first { $0.borderWidth > 0 }?.borderColor } + [o.canvas.laneViews["l"]?.layer?.borderColor]
    }
    func check(_ what: String, _ o: Driver, _ want: NSColor) {
      let grey = Theme.cg(want, in: o.canvas.effectiveAppearance), r = rings(o)
      if r != [grey, ida.nsColour.cgColor, grey] { finish(name, "\(what): the rings are \(r.map { $0.map { "\($0.components ?? [])" } ?? "none" })") }
    }
    for id in ["a", "l"] { d.canvas.selection.insert(id) }
    d.canvas.presence.taken = ["b": ida]
    check("with the keys", d, Theme.accent)
    shot(d, "active")
    guard let wc = Library.shared.open(d.wc.boardID!, in: nil) else { finish(name, "no second window") }
    let b = Driver(wc)
    d.later(0.5) { MainActor.assumeIsolated {
      b.canvas.selection = ["a", "l"]
      for o in [d, b] { o.canvas.presence.taken = ["b": ida] }
      goTo(b.window)
      check("another window with the keys", d, Theme.ringIdle)
      check("that window", b, Theme.accent)
      shot(d, "inactive")
      goTo(nil)
      check("another app with the keys", b, Theme.ringIdle)
      goTo(d.window)
      check("the keys again", d, Theme.accent)
      finish(name, nil)
    } }
  }

  /// A card written in has its misspellings marked, and corrected as the Mac is set when the writing begins; what its
  /// person chooses in the context menu, on or off, holds from then on, in the next card and on a back.
  @MainActor fileprivate static func spelling(_ d: Driver) {
    let name = "spelling", store = UserDefaults.standard, keys = [EditorTextView.checkingKey, EditorTextView.correctingKey]
    let kept = keys.map { store.object(forKey: $0) }
    keys.forEach(store.removeObject)
    func done(_ failure: String?) -> Never {
      for (k, v) in zip(keys, kept) { store.set(v, forKey: k) }
      finish(name, failure)
    }
    func write(_ what: String, back: Bool = false, marked: Bool, corrected: Bool) -> EditorTextView {
      d.canvas.endEditing()
      d.canvas.turned = back ? "a" : nil
      d.canvas.beginEdit("a")
      guard let e = d.canvas.editing?.view, d.canvas.editing?.back == back else { done("\(what): it is not written in") }
      let now = (e.isContinuousSpellCheckingEnabled, e.isAutomaticSpellingCorrectionEnabled)
      if now != (marked, corrected) { done("\(what): misspellings are marked \(now.0), corrected \(now.1), not \(marked), \(corrected)") }
      return e
    }
    /// The Mac's own setting as this app sees it, whatever a scripted run was launched with.
    func mac(_ on: Bool) {
      var args = store.volatileDomain(forName: UserDefaults.argumentDomain)
      args["NSAutomaticSpellingCorrectionEnabled"] = on
      store.removeVolatileDomain(forName: UserDefaults.argumentDomain)
      store.setVolatileDomain(args, forName: UserDefaults.argumentDomain)
      if NSSpellChecker.isAutomaticSpellingCorrectionEnabled != on { done("the Mac's correction could not be set \(on ? "on" : "off")") }
    }
    let notes = ["evtl kino ", "ggf reifen wechseln ", "i recieve teh parcel "]
    /// Each note typed key by key into the emptied front, as the text then reads.
    func type(_ left: [String], _ read: [String], corrected: Bool, then next: @escaping @MainActor ([String]) -> Void) {
      guard let note = left.first else { return next(read) }
      let e = write("a note", marked: true, corrected: corrected)
      d.window.makeFirstResponder(e)
      e.selectAll(nil)
      e.delete(nil)
      func press(_ rest: Substring) {
        guard let k = rest.first else {
          return d.later(1) { MainActor.assumeIsolated { type(Array(left.dropFirst()), read + [e.string], corrected: corrected, then: next) } }
        }
        d.key(String(k), code: k == " " ? 49 : 0)
        d.later(0.05) { MainActor.assumeIsolated { press(rest.dropFirst()) } }
      }
      press(note[...])
    }
    mac(false)
    _ = write("a first card, the Mac's correction off", marked: true, corrected: false)
    mac(true)
    write("its back, the Mac's correction on", back: true, marked: true, corrected: true).toggleContinuousSpellChecking(nil)
    _ = write("the marks switched off", marked: false, corrected: true)
    write("another card", marked: false, corrected: true).toggleContinuousSpellChecking(nil)
    type(notes, [], corrected: true) { read in
      if read == notes { done("with the Mac's correction on, nothing is corrected in \(notes)") }
      mac(false)
      write("the Mac's correction off again", marked: true, corrected: false).toggleAutomaticSpellingCorrection(nil)
      _ = write("switched on over the Mac", back: true, marked: true, corrected: true)
      mac(true)
      write("switched on, as the Mac", marked: true, corrected: true).toggleAutomaticSpellingCorrection(nil)
      _ = write("switched off over the Mac", back: true, marked: true, corrected: false)
      type(notes, [], corrected: false) { read in done(read == notes ? nil : "switched off, \(notes) became \(read)") }
    }
  }
}

extension SelfTest {
  /// Edit has TextEdit's menus of text commands, dim unless a text is written, and what is ticked in them holds for the
  /// next card, as what is ticked in the card's own menu does.
  @MainActor fileprivate static func textMenus(_ d: Driver) {
    let name = "text-menus", store = UserDefaults.standard
    let edit = NSApp.mainMenu!.item(withTitle: "Edit")!.submenu!
    let menus = ["Spelling and Grammar", "Substitutions", "Transformations", "Speech"]
    let ticked = ["Check Spelling While Typing", "Check Grammar With Spelling", "Correct Spelling Automatically", "Smart Copy/Paste",
                  "Smart Quotes", "Smart Dashes", "Smart Links", "Data Detectors", "Text Replacement"]
    let keys = ["BreezyCheckSpelling", "BreezyCorrectSpelling", "BreezyCheckGrammar", "BreezySmartCopyPaste", "BreezySmartQuotes",
                "BreezySmartDashes", "BreezySmartLinks", "BreezyDataDetectors", "BreezyTextReplacement"]
    let kept = keys.map { store.object(forKey: $0) }
    keys.forEach(store.removeObject)
    func done(_ failure: String?) -> Never {
      for (k, v) in zip(keys, kept) { store.set(v, forKey: k) }
      finish(name, failure)
    }
    func check(_ ok: Bool, _ what: @autoclosure () -> String) { if !ok { done(what()) } }
    let found = edit.items.compactMap { $0.submenu?.title }.filter(menus.contains)
    check(found == menus, "Edit has \(found)")
    let items = menus.flatMap { edit.item(withTitle: $0)!.submenu!.items.filter { !$0.isSeparatorItem } }
    func item(_ title: String) -> NSMenuItem { items.first { $0.title == title }! }
    // as made, before AppKit moves them to this keyboard's keys, where the two still have to differ
    let made = MainMenu.make().item(withTitle: "Edit")!.submenu!.item(withTitle: "Spelling and Grammar")!.submenu!
    let named = made.items.prefix(2).map(\.keyEquivalent)
    check(named == [":", ";"], "their keys are \(named)")
    let here = ["Show Spelling and Grammar", "Check Document Now"].map { "\(item($0).keyEquivalentModifierMask.rawValue) \(item($0).keyEquivalent)" }
    check(here[0] != here[1], "on this keyboard both are \(here)")
    /// Who would take `i` as things stand, as AppKit looks for one to enable it.
    func taker(_ i: NSMenuItem) -> AnyObject? {
      var chain: [AnyObject] = [], r = d.window.firstResponder
      while let x = r { chain.append(x); r = x.nextResponder }
      chain += [d.window, d.wc, NSApp, NSApp.delegate as AnyObject]
      return chain.first { $0.responds(to: i.action!) }
    }
    func on(_ i: NSMenuItem) -> Bool {
      guard let t = taker(i) else { return false }
      // the menu's own order of asking
      return (t as? NSMenuItemValidation)?.validateMenuItem(i) ?? (t as? NSUserInterfaceValidations)?.validateUserInterfaceItem(i) ?? true
    }
    func choose(_ title: String) { _ = d.window.firstResponder?.tryToPerform(item(title).action!, with: item(title)) }
    func ticks(_ titles: [String]) -> [Bool] { titles.map { _ = on(item($0)); return item($0).state == .on } }
    func write() -> EditorTextView {
      d.canvas.endEditing()
      d.canvas.beginEdit("a")
      guard let e = d.canvas.editing?.view else { done("the card is not written in") }
      return e
    }
    d.window.makeFirstResponder(d.canvas)
    let lit = items.filter(on).map { "\($0.title) by \(type(of: taker($0)!))" }
    check(lit.isEmpty, "with nothing written \(lit) are on")
    _ = write()
    let dim = items.map(\.title).filter { $0 != "Stop Speaking" && !on(item($0)) }
    check(dim.isEmpty, "while a card is written \(dim) are off")
    let before = ticks(ticked)
    let e = write()
    check(keys.allSatisfy { store.object(forKey: $0) == nil }, "unticked, kept: \(keys.filter { store.object(forKey: $0) != nil })")
    for (title, was) in zip(ticked, before) where title != "Check Spelling While Typing" {
      choose(title)
      check(ticks([title]) == [!was], "\(title) did not change from the menu")
    }
    let chosen = ticks(ticked)
    d.canvas.endEditing()
    let next = write()
    check(next !== e && ticks(ticked) == chosen, "the next card has \(ticks(ticked)), not \(chosen)")
    // the card's own menu is about the same
    choose("Smart Quotes")
    let own = next.menu(for: d.event(.rightMouseDown, next.frame.origin))
    let quotes = own?.items.lazy.compactMap { $0.submenu?.items.first { $0.action == item("Smart Quotes").action } }.first
    check(quotes != nil, "the card’s menu has no Smart Quotes")
    check(on(quotes!) && (quotes!.state == .on) != chosen[4], "the card’s menu has another tick")
    // as AppKit's panel does it, past the menus
    next.isAutomaticDashSubstitutionEnabled.toggle()
    _ = write()
    check(ticks(["Smart Quotes", "Smart Dashes"]) == [!chosen[4], !chosen[5]], "what was ticked last is lost")
    d.window.makeFirstResponder(d.canvas.editing!.view)
    d.canvas.editing!.view.setSelectedRange(NSRange(location: 0, length: 4))
    choose("Make Upper Case")
    d.canvas.endEditing()
    check(d.board.card("a")?.text == "MINE", "Make Upper Case left “\(d.board.card("a")?.text ?? "")”")
    done(nil)
  }

  /// Return confirms Delete board and Leave Space, which their person chose, and ⌫, again or held down, does not.
  @MainActor fileprivate static func deleteReturn(_ d: Driver) {
    let name = "delete-return", list = d.wc.list, mine = d.wc.boardID!
    func check(_ ok: Bool, _ what: @autoclosure () -> String) { if !ok { finish(name, what()) } }
    func press(_ w: NSWindow, _ chars: String, _ code: UInt16, again: Bool = false) -> Bool {
      w.performKeyEquivalent(with: NSEvent.keyEvent(with: .keyDown, location: .zero, modifierFlags: [], timestamp: ProcessInfo.processInfo.systemUptime,
        windowNumber: w.windowNumber, context: nil, characters: chars, charactersIgnoringModifiers: chars, isARepeat: again, keyCode: code)!)
    }
    func there() -> Bool { Library.shared.spaces.local.store.boards.contains { $0.id == mine } }
    d.wc.listShown = true
    d.later(0.5) { MainActor.assumeIsolated {
      list.delete(nil)
      guard let sheet = d.window.attachedSheet else { finish(name, "Delete asked nothing") }
      check(!press(sheet, "\u{7f}", 51) && !press(sheet, "\u{7f}", 51, again: true) && d.window.attachedSheet === sheet && there(), "⌫ answered the question")
      check(press(sheet, "\u{1b}", 53), "Esc is not taken")
      d.later(0.5) { MainActor.assumeIsolated {
        check(d.window.attachedSheet == nil && there(), "Esc did not cancel")
        list.delete(nil)
        guard let sheet = d.window.attachedSheet else { finish(name, "Delete asked nothing again") }
        check(press(sheet, "\r", 36), "Return is not taken by Delete board")
        d.later(0.5) { MainActor.assumeIsolated {
          check(!there(), "Return did not delete the board")
          let space = Library.shared.spaces.join(Invite(server: "http://localhost:9/sync.php", space: newID(), secret: newID(), name: "Home"))
          let item = NSMenuItem(title: "Leave Space…", action: #selector(AppDelegate.leaveSpace(_:)), keyEquivalent: "")
          item.representedObject = space
          var taken: Bool?
          let answer = Timer(timeInterval: 0.5, repeats: false) { _ in
            MainActor.assumeIsolated {
              guard let w = NSApp.modalWindow else { return }
              taken = press(w, "\r", 36)
              if taken != true { NSApp.abortModal() }
            }
          }
          RunLoop.main.add(answer, forMode: .common)
          NSApp.sendAction(item.action!, to: NSApp.delegate, from: item)
          check(taken == true, "Return is not taken by Leave Space")
          check(!Library.shared.spaces.groups.contains { $0 === space }, "Return did not leave the space")
          finish(name, nil)
        } }
      } }
    } }
  }
}
