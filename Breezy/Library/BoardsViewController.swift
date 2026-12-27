import AppKit
import BreezyKit

/// The list in a board window's sidebar: each group's boards, to show, open, rename, add, move and delete. What it marks
/// is the board its window shows, or a space's name while the list has the keyboard.
@MainActor final class BoardsViewController: NSViewController, NSOutlineViewDataSource, NSOutlineViewDelegate, NSTextFieldDelegate, NSMenuDelegate, NSMenuItemValidation {
  private weak var owner: BoardWindowController?

  /// A group, or a board in one.
  final class Row {
    let group: Spaces.Group
    let board: (id: String, title: String)?
    var children: [Row] = []

    init(group: Spaces.Group, board: (id: String, title: String)? = nil) {
      self.group = group
      self.board = board
    }
  }

  let outline = BoardList()
  let status = NSTextField(labelWithString: "")
  /// The last of its views Tab goes through.
  private(set) var lastKeyView = NSView()
  private var rows: [Row] = []
  /// A reload would take the name's field away; it waits for the end, and until AppKit is done with that. From the start of
  /// a rename AppKit's list listens for the end of any field's editing, and gives itself the keyboard after a Return; it
  /// stops at the end of the name's, but not when the row has gone by then: the next Return in Find went to the list.
  private var renaming = false {
    didSet {
      if renaming { return }
      ended = true
      DispatchQueue.main.async { [weak self] in self?.settle() }
    }
  }
  /// A rename ended and the list isn't reloaded since.
  private var ended = false
  /// While the list marks a row of itself, rather than its person.
  private var marking = false
  /// Showing the row chosen, when that waits.
  private var showing: DispatchWorkItem?
  private var shownAt = Date.distantPast
  /// Before the first click of a double-click: the board the window showed, and where boards had been left, in it and last.
  private var before: (board: String?, left: [String: Place], places: Places)?
  /// The row under a press as its person saw it.
  private var aimed: Row?

  init(owner: BoardWindowController) {
    self.owner = owner
    super.init(nibName: nil, bundle: nil)
  }

  required init?(coder: NSCoder) { fatalError() }

  override func loadView() {
    let column = NSTableColumn(identifier: NSUserInterfaceItemIdentifier("title"))
    outline.addTableColumn(column)
    outline.outlineTableColumn = column
    outline.headerView = nil
    outline.style = .sourceList
    outline.rowHeight = 28
    outline.floatsGroupRows = false
    outline.dataSource = self
    outline.delegate = self
    outline.target = self
    outline.doubleAction = #selector(openClicked)
    outline.rename = { [weak self] in self?.rename($0) }
    outline.pressed = { [weak self] in
      self?.settle()
      self?.before = self?.owner.map { ($0.boardID, $0.left, Library.shared.places) }
    }
    outline.meant = { [weak self] in self?.aimed.flatMap { self?.index($0.group, $0.board?.id) } }
    outline.left = { [weak self] in self?.mark() }
    let menu = NSMenu()
    menu.delegate = self
    outline.menu = menu
    let scroll = NSScrollView()
    scroll.documentView = outline
    scroll.hasVerticalScroller = true
    scroll.drawsBackground = false
    let add = NSButton(image: NSImage(systemSymbolName: "plus", accessibilityDescription: "New Board")!, target: self, action: #selector(addBoard(_:)))
    let remove = NSButton(image: NSImage(systemSymbolName: "minus", accessibilityDescription: "Delete Board")!, target: self, action: #selector(delete(_:)))
    for b in [add, remove] { b.bezelStyle = .accessoryBarAction }
    // the buttons only with Keyboard navigation on in System Settings
    outline.nextKeyView = add
    add.nextKeyView = remove
    lastKeyView = remove
    // the secondary colour is 3.1:1 on the list
    status.textColor = .labelColor
    status.font = .systemFont(ofSize: NSFont.smallSystemFontSize)
    // whole in the narrowest list too, whose end is how many changes wait
    status.lineBreakMode = .byWordWrapping
    status.maximumNumberOfLines = 3
    status.cell?.truncatesLastVisibleLine = true
    status.setContentCompressionResistancePriority(.defaultLow, for: .horizontal)
    let bar = NSStackView(views: [add, remove, status])
    bar.spacing = 4
    bar.edgeInsets = NSEdgeInsets(top: 6, left: 8, bottom: 8, right: 4)
    let stack = NSStackView(views: [scroll, bar])
    stack.orientation = .vertical
    stack.spacing = 0
    stack.alignment = .leading
    scroll.setContentHuggingPriority(.defaultLow, for: .vertical)
    NSLayoutConstraint.activate([scroll.widthAnchor.constraint(equalTo: stack.widthAnchor), bar.widthAnchor.constraint(equalTo: stack.widthAnchor),
      // a third line has the bar grow, which by itself it does not
      status.topAnchor.constraint(greaterThanOrEqualTo: bar.topAnchor, constant: 4), status.bottomAnchor.constraint(lessThanOrEqualTo: bar.bottomAnchor, constant: -4),
    ])
    view = stack
    let nc = NotificationCenter.default
    nc.addObserver(self, selector: #selector(reload), name: .boardsChanged, object: nil)
    nc.addObserver(self, selector: #selector(updateStatus), name: .syncStatusChanged, object: nil)
    nc.addObserver(self, selector: #selector(showPeople), name: .peopleChanged, object: nil)
    nc.addObserver(self, selector: #selector(showNews), name: .newsChanged, object: nil)
    reload()
  }

  private var selectedRow: Row? { outline.item(atRow: outline.selectedRow) as? Row }
  var selectedGroup: Spaces.Group? { selectedRow?.group }
  /// The group whose name is marked.
  var markedGroup: Spaces.Group? { selectedRow.flatMap { $0.board == nil ? $0.group : nil } }

  /// On this device shows only when it has boards or the Mac is in no space.
  @objc func reload() {
    guard !renaming else { return }
    ended = false
    let spaces = Library.shared.spaces
    let kept = selectedRow.map { ($0.group, $0.board?.id) }
    rows = spaces.groups.filter { $0.space != nil || spaces.spaces.isEmpty || !$0.store.boards.isEmpty }.map { g in
      let r = Row(group: g)
      r.children = g.store.boards.map { Row(group: g, board: $0) }
      return r
    }
    marking = true
    outline.reloadData()
    outline.expandItem(nil, expandChildren: true)
    mark(kept.flatMap { index($0.0, $0.1) })
    // AppKit leaves it to the window once the field it would go back through is gone
    if let window = view.window, window.firstResponder === window, outline.focused { window.makeFirstResponder(outline) }
  }

  private func index(_ group: Spaces.Group, _ board: String?) -> Int? {
    let row = rows.first { $0.group === group }
    guard let row = board == nil ? row : row?.children.first(where: { $0.board?.id == board }) else { return nil }
    let i = outline.row(forItem: row)
    return i < 0 ? nil : i
  }

  /// Marks row `i`, else the board shown, without showing it.
  private func mark(_ i: Int? = nil) {
    if i == nil { showing?.cancel() }
    marking = true
    let shown = owner?.boardID.flatMap { id in Library.shared.spaces.group(of: id).flatMap { index($0, id) } }
    if let i = i ?? shown { outline.selectRowIndexes([i], byExtendingSelection: false) } else { outline.deselectAll(nil) }
    marking = false
    updateStatus()
  }

  /// Follows its window to the board it shows now.
  func follow() {
    guard isViewLoaded, !renaming else { return }
    mark()
    if outline.selectedRow >= 0 { outline.scrollRowToVisible(outline.selectedRow) }
  }

  /// Marks `group`'s name, for what is done next to be done there, with the keyboard in the list. Ends a rename first,
  /// which brings the list up to date.
  func select(_ group: Spaces.Group) {
    endRename()
    view.window?.makeFirstResponder(outline)
    guard let i = index(group, nil) else { return }
    mark(i)
    outline.scrollRowToVisible(i)
  }

  /// Before the window hands a press on, as it ends a rename first, which can put another row under the pointer.
  func aim(_ event: NSEvent) {
    aimed = renaming ? outline.item(atRow: outline.row(at: outline.convert(event.locationInWindow, from: nil))) as? Row : nil
  }

  func endRename() {
    if renaming { view.window?.makeFirstResponder(outline) }
    settle()
  }

  private func settle() { if ended { reload() } }

  /// Has `board`'s name ready to be typed over, its row marked if `marked`.
  func rename(_ board: String, marked: Bool = true) {
    endRename()
    guard let group = Library.shared.spaces.group(of: board), let i = index(group, board) else { return }
    view.window?.makeFirstResponder(outline)
    if marked { mark(i) }
    outline.scrollRowToVisible(i)
    outline.layoutSubtreeIfNeeded()
    rename(i)
  }

  func outlineViewSelectionDidChange(_ notification: Notification) {
    guard !marking else { return }
    showing?.cancel()
    updateStatus()
    guard let row = selectedRow else { return mark() }
    guard let id = row.board?.id, id != owner?.boardID else { return }
    // boards run through with the arrows are not each opened
    guard -shownAt.timeIntervalSinceNow < 0.25 else { return show(id) }
    let work = DispatchWorkItem { [weak self] in self?.show(id) }
    showing = work
    DispatchQueue.main.asyncAfter(deadline: .now() + 0.15, execute: work)
  }

  private func show(_ id: String) {
    Library.shared.open(id, in: owner)
    shownAt = Date()
    if owner?.boardID != id { mark() }
  }

  /// Each shown board row's people, in place, so that a title being renamed keeps its field editor.
  @objc private func showPeople() { eachBoard { cell, id, group in cell.initials = people(on: id, in: group) } }

  /// Each shown board row's word of what is new on it, in place too.
  @objc private func showNews() { eachBoard { cell, id, group in cell.new.word = group.store.news(on: id) ?? "" } }

  private func eachBoard(_ show: (BoardCell, String, Spaces.Group) -> Void) {
    for i in 0..<outline.numberOfRows {
      guard let row = outline.item(atRow: i) as? Row, let b = row.board,
            let cell = outline.view(atColumn: 0, row: i, makeIfNecessary: false) as? BoardCell else { continue }
      show(cell, b.id, row.group)
    }
  }

  private func people(on board: String, in group: Spaces.Group) -> NSAttributedString {
    let s = NSMutableAttributedString()
    for p in group.live?.people(on: board) ?? [] {
      s.append(NSAttributedString(string: p.initials + " ", attributes: [.foregroundColor: p.nsColour, .font: NSFont.systemFont(ofSize: 11, weight: .semibold)]))
    }
    return s
  }

  @objc func updateStatus() {
    let g = selectedGroup
    status.stringValue = g?.space == nil ? "" : g!.engine.status.lines().joined(separator: " · ")
    status.toolTip = status.stringValue
  }

  func outlineView(_ outlineView: NSOutlineView, numberOfChildrenOfItem item: Any?) -> Int { (item as? Row)?.children.count ?? rows.count }
  func outlineView(_ outlineView: NSOutlineView, child index: Int, ofItem item: Any?) -> Any { (item as? Row)?.children[index] ?? rows[index] }
  func outlineView(_ outlineView: NSOutlineView, isItemExpandable item: Any) -> Bool { (item as? Row)?.board == nil }
  func outlineView(_ outlineView: NSOutlineView, isGroupItem item: Any) -> Bool { (item as? Row)?.board == nil }

  func outlineView(_ outlineView: NSOutlineView, viewFor tableColumn: NSTableColumn?, item: Any) -> NSView? {
    guard let row = item as? Row else { return nil }
    let cell = BoardCell()
    let field = NSTextField(string: row.board?.title ?? row.group.name)
    field.isBordered = false
    field.drawsBackground = false
    field.lineBreakMode = .byTruncatingTail
    // the whole name over one cut off
    field.allowsExpansionToolTips = true
    // editable only once asked: AppKit's own editing began at the first click of a double-click
    field.isSelectable = false
    field.delegate = self
    field.identifier = row.board.map { NSUserInterfaceItemIdentifier($0.id) }
    field.translatesAutoresizingMaskIntoConstraints = false
    cell.addSubview(field)
    cell.textField = field
    let people = cell.people
    if let b = row.board {
      cell.initials = self.people(on: b.id, in: row.group)
      cell.new.word = row.group.store.news(on: b.id) ?? ""
    }
    people.setContentCompressionResistancePriority(.required, for: .horizontal)
    let end = NSStackView(views: [people, cell.new])
    end.spacing = 4
    end.setHuggingPriority(.required, for: .horizontal)
    end.translatesAutoresizingMaskIntoConstraints = false
    cell.addSubview(end)
    NSLayoutConstraint.activate([
      field.leadingAnchor.constraint(equalTo: cell.leadingAnchor, constant: 4),
      field.trailingAnchor.constraint(equalTo: end.leadingAnchor, constant: -4),
      end.trailingAnchor.constraint(equalTo: cell.trailingAnchor, constant: -4),
      field.centerYAnchor.constraint(equalTo: cell.centerYAnchor),
      end.centerYAnchor.constraint(equalTo: cell.centerYAnchor),
    ])
    return cell
  }

  private func rename(_ i: Int) {
    guard (outline.item(atRow: i) as? Row)?.board != nil,
          let field = (outline.view(atColumn: 0, row: i, makeIfNecessary: false) as? NSTableCellView)?.textField else { return }
    field.isEditable = true
    renaming = view.window?.makeFirstResponder(field) == true
  }

  /// Esc ends a rename as one left empty, which changes nothing: AppKit's own way tells no one of the end, and its list
  /// would listen on. Tab leaves the keyboard with the list, not with what comes after the name.
  func control(_ control: NSControl, textView: NSTextView, doCommandBy command: Selector) -> Bool {
    let esc = command == #selector(NSResponder.cancelOperation(_:))
    guard renaming, esc || [#selector(NSResponder.insertTab(_:)), #selector(NSResponder.insertBacktab(_:))].contains(command) else { return false }
    if esc { textView.string = "" }
    endRename()
    return true
  }

  func controlTextDidEndEditing(_ obj: Notification) {
    defer { renaming = false }
    guard let field = obj.object as? NSTextField, let id = field.identifier?.rawValue,
          let row = rows.flatMap(\.children).first(where: { $0.board?.id == id }), let b = row.board else { return }
    let title = field.stringValue.trimmingCharacters(in: .whitespacesAndNewlines)
    // the name as the rename began: one left alone keeps what someone else has made of it since
    if !title.isEmpty, title != b.title { Library.shared.rename(b.id, title, from: owner) }
  }

  /// A double-click, whose first click has shown the board here: the window goes back to the one it had, as if it had
  /// never shown this one, and the board gets one more window. A window that had no board keeps this one instead.
  @objc private func openClicked() {
    guard let id = (outline.item(atRow: outline.clickedRow) as? Row)?.board?.id else { return }
    showing?.cancel()
    if let owner, let before, before.board != id, owner.boardID == id {
      guard let had = before.board else { return }
      Library.shared.open(had, in: owner)
      owner.left[id] = before.left[id]
      Library.shared.places[id] = before.places[id]
    }
    Library.shared.openBeside(owner, id)
    mark()
  }

  @objc private func openInWindow(_ sender: NSMenuItem) {
    guard let id = sender.representedObject as? String else { return }
    Library.shared.openBeside(owner, id)
  }

  /// The context menu's Rename: the board shown stays the one marked. The menu can be another window's than the key one.
  @objc private func renameClicked(_ sender: NSMenuItem) {
    guard let id = sender.representedObject as? String else { return }
    view.window?.makeKeyAndOrderFront(nil)
    rename(id, marked: false)
  }

  /// The + button and a space's New Board.
  @objc private func addBoard(_ sender: Any?) {
    endRename()
    let group = (sender as? NSMenuItem)?.representedObject as? Spaces.Group ?? selectedGroup ?? Library.shared.spaces.local!
    Library.shared.newBoard(in: group, window: owner)
  }

  /// Edit → Delete, ⌫ in the list, the − button and the context menu.
  @objc func delete(_ sender: Any?) {
    endRename()
    let clicked = (sender as? NSMenuItem)?.representedObject as? Row
    guard let row = clicked ?? selectedRow, let b = row.board, let window = view.window else { return NSSound.beep() }
    let alert = NSAlert()
    alert.messageText = "Delete “\(b.title)”?"
    alert.informativeText = row.group.space == nil
      ? "This can’t be undone." : "\(row.group.live?.othersOn(b.id) ?? "")It is deleted on every device in “\(row.group.name)”. This can’t be undone."
    // not marked destructive, which would take Return from it: its person chose this
    alert.addButton(withTitle: "Delete")
    alert.addButton(withTitle: "Cancel")
    alert.beginSheetModal(for: window) { response in
      guard response == .alertFirstButtonReturn else { return }
      MainActor.assumeIsolated {
        Library.shared.delete(b.id, in: row.group, from: self.owner)
      }
    }
  }

  /// Edit's Delete is off without a board marked.
  func validateMenuItem(_ item: NSMenuItem) -> Bool {
    item.action != #selector(delete(_:)) || ((item.representedObject as? Row) ?? selectedRow)?.board != nil
  }

  /// A board's Open in New Window, Rename, Move to and Delete, or a group's New Board and a space's Rename, Share and
  /// Leave, for the clicked row: the window goes on showing its board.
  func menuNeedsUpdate(_ menu: NSMenu) {
    menu.removeAllItems()
    guard let row = outline.item(atRow: outline.clickedRow) as? Row else { return }
    endRename()
    if let b = row.board {
      let open = NSMenuItem(title: "Open in New Window", action: #selector(openInWindow(_:)), keyEquivalent: "")
      open.target = self
      open.representedObject = b.id
      menu.addItem(open)
      let rename = NSMenuItem(title: "Rename", action: #selector(renameClicked(_:)), keyEquivalent: "")
      rename.target = self
      rename.representedObject = b.id
      menu.addItem(rename)
      let move = NSMenuItem(title: "Move to", action: nil, keyEquivalent: "")
      move.submenu = Move.menu(for: b.id)
      menu.addItem(move)
      let delete = NSMenuItem(title: "Delete", action: #selector(delete(_:)), keyEquivalent: "")
      delete.target = self
      delete.representedObject = row
      menu.addItem(delete)
      return
    }
    let new = NSMenuItem(title: "New Board", action: #selector(addBoard(_:)), keyEquivalent: "")
    new.target = self
    new.representedObject = row.group
    menu.addItem(new)
    if row.group.space != nil {
      let renameSpace = NSMenuItem(title: "Rename Space…", action: #selector(AppDelegate.renameSpace(_:)), keyEquivalent: "")
      renameSpace.representedObject = row.group
      menu.addItem(renameSpace)
      let shareInvite = NSMenuItem(title: "Share Invite", action: #selector(AppDelegate.shareInvite(_:)), keyEquivalent: "")
      shareInvite.representedObject = row.group
      menu.addItem(shareInvite)
      let leaveSpace = NSMenuItem(title: "Leave Space…", action: #selector(AppDelegate.leaveSpace(_:)), keyEquivalent: "")
      leaveSpace.representedObject = row.group
      menu.addItem(leaveSpace)
    }
  }

  override func keyDown(with event: NSEvent) {
    if event.keyCode == 51 || event.keyCode == 117 { delete(nil) } else { super.keyDown(with: event) }
  }
}

/// Renames as the Finder does: by Return, or by one click on the selected name once no second click has followed.
final class BoardList: NSOutlineView {
  var rename: (Int) -> Void = { _ in }
  /// Before the first click of what may become a double-click.
  var pressed: () -> Void = {}
  /// The row a press is for, where that may no longer be the one under it.
  var meant: () -> Int? = { nil }
  /// Once the keyboard has gone elsewhere, a name's field in the list aside.
  var left: () -> Void = {}
  /// Whether it or a name's field had the keyboard last.
  private(set) var focused = false
  private var focusedBy: NSEvent?
  private var pending: DispatchWorkItem?

  override func mouseDown(with event: NSEvent) {
    pending?.cancel()
    if event.clickCount == 1 { pressed() }
    if let i = meant(), i != row(at: convert(event.locationInWindow, from: nil)) { return selectRowIndexes([i], byExtendingSelection: false) }
    // the click that brings the keyboard here renames nothing
    let came = focusedBy === event
    let p = convert(event.locationInWindow, from: nil), i = row(at: p)
    let name = (i < 0 ? nil : view(atColumn: 0, row: i, makeIfNecessary: false) as? NSTableCellView)?.textField
    let again = !came && i == selectedRow && event.clickCount == 1
      && event.modifierFlags.intersection([.command, .shift, .control]).isEmpty && name.map { $0.bounds.contains($0.convert(p, from: self)) } == true
    super.mouseDown(with: event)
    guard again else { return }
    let work = DispatchWorkItem { [weak self] in
      guard let self, window?.isKeyWindow == true, window?.firstResponder === self, selectedRow == i else { return }
      rename(i)
    }
    pending = work
    DispatchQueue.main.asyncAfter(deadline: .now() + NSEvent.doubleClickInterval, execute: work)
  }

  override func keyDown(with event: NSEvent) {
    pending?.cancel()
    switch event.keyCode {
    case 36, 76: rename(selectedRow)
    case 48: window?.tab(from: self, event)
    default: super.keyDown(with: event)
    }
  }

  override func becomeFirstResponder() -> Bool {
    focused = true
    focusedBy = NSApp.currentEvent
    return super.becomeFirstResponder()
  }

  override func resignFirstResponder() -> Bool {
    DispatchQueue.main.async { [weak self] in
      guard let self, focused, let now = window?.firstResponder, now !== self, now !== window else { return }
      if let editor = now as? NSTextView, editor.isFieldEditor, (editor.delegate as? NSView)?.isDescendant(of: self) == true { return }
      focused = false
      left()
    }
    return super.resignFirstResponder()
  }

  /// AppKit asks here on its way from a name's field to the window's `undo:`.
  override func responds(to selector: Selector!) -> Bool {
    if let editor = window?.firstResponder as? NSTextView, editor.isFieldEditor, (editor.delegate as? NSView)?.isDescendant(of: self) == true {
      editor.keepUndo(from: selector)
    }
    return super.responds(to: selector)
  }
}

/// A row of the list: its title and, for a board, the initials of whoever is on it and what is new there.
private final class BoardCell: NSTableCellView {
  let people = NSTextField(labelWithString: "")
  let new = NewTagView()
  var initials = NSAttributedString() { didSet { showInitials() } }
  override var backgroundStyle: NSView.BackgroundStyle { didSet { showInitials() } }

  /// In their colours, or on the selection's in the title's.
  private func showInitials() {
    let s = NSMutableAttributedString(attributedString: initials)
    if backgroundStyle == .emphasized {
      s.addAttribute(.foregroundColor, value: NSColor.alternateSelectedControlTextColor, range: NSRange(location: 0, length: s.length))
    }
    people.attributedStringValue = s
    // empty, it would take room from the title still
    people.isHidden = s.length == 0
  }
}
