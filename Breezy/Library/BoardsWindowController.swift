import AppKit
import BreezyKit

/// The Boards window: each group's boards, to open, rename, add, move and delete.
@MainActor final class BoardsWindowController: NSWindowController, NSOutlineViewDataSource, NSOutlineViewDelegate, NSTextFieldDelegate, NSMenuDelegate {
  static let shared = BoardsWindowController()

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

  private let outline = BoardList()
  let status = NSTextField(labelWithString: "")
  private var rows: [Row] = []
  /// A reload would take the name's field away; it waits for the end.
  private var renaming = false { didSet { if !renaming { reload() } } }

  init() {
    let window = NSWindow(
      contentRect: NSRect(x: 0, y: 0, width: 360, height: 420), styleMask: [.titled, .closable, .miniaturizable, .resizable],
      backing: .buffered, defer: false)
    window.title = "Boards"
    window.minSize = NSSize(width: 280, height: 240)
    super.init(window: window)
    window.center()
    window.setFrameAutosaveName("Boards")
    window.identifier = BoardRestorer.boards
    window.restorationClass = BoardRestorer.self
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
    outline.cancelled = { [weak self] in self?.renaming = false }
    let menu = NSMenu()
    menu.delegate = self
    outline.menu = menu
    let scroll = NSScrollView()
    scroll.documentView = outline
    scroll.hasVerticalScroller = true
    let add = NSButton(image: NSImage(systemSymbolName: "plus", accessibilityDescription: "New Board")!, target: nil, action: #selector(AppDelegate.newBoard(_:)))
    let remove = NSButton(image: NSImage(systemSymbolName: "minus", accessibilityDescription: "Delete Board")!, target: self, action: #selector(delete(_:)))
    for b in [add, remove] { b.bezelStyle = .accessoryBarAction }
    status.textColor = .secondaryLabelColor
    status.font = .systemFont(ofSize: NSFont.smallSystemFontSize)
    status.lineBreakMode = .byTruncatingTail
    let bar = NSStackView(views: [add, remove, status])
    bar.spacing = 4
    bar.edgeInsets = NSEdgeInsets(top: 6, left: 8, bottom: 8, right: 12)
    let stack = NSStackView(views: [scroll, bar])
    stack.orientation = .vertical
    stack.spacing = 0
    stack.alignment = .leading
    scroll.setContentHuggingPriority(.defaultLow, for: .vertical)
    NSLayoutConstraint.activate([scroll.widthAnchor.constraint(equalTo: stack.widthAnchor), bar.widthAnchor.constraint(equalTo: stack.widthAnchor)])
    window.contentView = stack
    NotificationCenter.default.addObserver(forName: .boardsChanged, object: nil, queue: .main) { [weak self] _ in
      MainActor.assumeIsolated { self?.reload() }
    }
    NotificationCenter.default.addObserver(forName: .syncStatusChanged, object: nil, queue: .main) { [weak self] _ in
      MainActor.assumeIsolated { self?.updateStatus() }
    }
    NotificationCenter.default.addObserver(forName: .peopleChanged, object: nil, queue: .main) { [weak self] _ in
      MainActor.assumeIsolated { self?.showPeople() }
    }
    reload()
  }

  required init?(coder: NSCoder) { fatalError() }

  private var selectedRow: Row? { outline.item(atRow: outline.selectedRow) as? Row }
  var selectedGroup: Spaces.Group? { selectedRow?.group }

  /// On this device shows only when it has boards or the Mac is in no space.
  func reload() {
    guard !renaming else { return }
    let spaces = Library.shared.spaces
    let kept = selectedRow.map { ($0.group, $0.board?.id) }
    rows = spaces.groups.filter { $0.space != nil || spaces.spaces.isEmpty || !$0.store.boards.isEmpty }.map { g in
      let r = Row(group: g)
      r.children = g.store.boards.map { Row(group: g, board: $0) }
      return r
    }
    outline.reloadData()
    outline.expandItem(nil, expandChildren: true)
    var i = -1
    if let (group, board) = kept, let groupRow = rows.first(where: { $0.group === group }) {
      var row: Row? = groupRow
      if let board { row = groupRow.children.first { $0.board?.id == board } }
      i = row.map { outline.row(forItem: $0) } ?? -1
    }
    if i >= 0 { outline.selectRowIndexes([i], byExtendingSelection: false) } else { outline.deselectAll(nil) }
    updateStatus()
    // AppKit leaves it to the window once the field it would go back through is gone
    if window?.firstResponder === window { window?.makeFirstResponder(outline) }
  }

  /// Ends a rename first, which brings the list up to date.
  func select(_ group: Spaces.Group, board: String? = nil) {
    window?.makeFirstResponder(outline)
    let row = rows.first { $0.group === group }
    guard let row = board == nil ? row : row?.children.first(where: { $0.board?.id == board }) else { return outline.deselectAll(nil) }
    let i = outline.row(forItem: row)
    guard i >= 0 else { return }
    outline.selectRowIndexes([i], byExtendingSelection: false)
    outline.scrollRowToVisible(i)
  }

  /// Each shown board row's people, in place, so that a title being renamed keeps its field editor.
  private func showPeople() {
    for i in 0..<outline.numberOfRows {
      guard let row = outline.item(atRow: i) as? Row, let b = row.board,
            let cell = outline.view(atColumn: 0, row: i, makeIfNecessary: false) as? BoardCell else { continue }
      cell.initials = people(on: b.id, in: row.group)
    }
  }

  private func people(on board: String, in group: Spaces.Group) -> NSAttributedString {
    let s = NSMutableAttributedString()
    for p in group.live?.people(on: board) ?? [] {
      s.append(NSAttributedString(string: p.initials + " ", attributes: [.foregroundColor: p.nsColour, .font: NSFont.systemFont(ofSize: 11, weight: .semibold)]))
    }
    return s
  }

  func updateStatus() {
    guard let g = selectedGroup, g.space != nil else { return status.stringValue = "" }
    status.stringValue = g.engine.status.lines().joined(separator: " · ")
  }

  func outlineView(_ outlineView: NSOutlineView, numberOfChildrenOfItem item: Any?) -> Int { (item as? Row)?.children.count ?? rows.count }
  func outlineView(_ outlineView: NSOutlineView, child index: Int, ofItem item: Any?) -> Any { (item as? Row)?.children[index] ?? rows[index] }
  func outlineView(_ outlineView: NSOutlineView, isItemExpandable item: Any) -> Bool { (item as? Row)?.board == nil }
  func outlineView(_ outlineView: NSOutlineView, isGroupItem item: Any) -> Bool { (item as? Row)?.board == nil }
  func outlineViewSelectionDidChange(_ notification: Notification) { updateStatus() }

  func outlineView(_ outlineView: NSOutlineView, viewFor tableColumn: NSTableColumn?, item: Any) -> NSView? {
    guard let row = item as? Row else { return nil }
    let cell = BoardCell()
    let field = NSTextField(string: row.board?.title ?? row.group.name)
    field.isBordered = false
    field.drawsBackground = false
    // editable only once asked: AppKit's own editing began at the first click of a double-click
    field.isSelectable = false
    field.delegate = self
    field.identifier = row.board.map { NSUserInterfaceItemIdentifier($0.id) }
    field.translatesAutoresizingMaskIntoConstraints = false
    cell.addSubview(field)
    cell.textField = field
    let people = cell.people
    if let b = row.board { cell.initials = self.people(on: b.id, in: row.group) }
    people.translatesAutoresizingMaskIntoConstraints = false
    people.setContentCompressionResistancePriority(.required, for: .horizontal)
    cell.addSubview(people)
    NSLayoutConstraint.activate([
      field.leadingAnchor.constraint(equalTo: cell.leadingAnchor, constant: 4),
      field.trailingAnchor.constraint(equalTo: people.leadingAnchor, constant: -4),
      people.trailingAnchor.constraint(equalTo: cell.trailingAnchor, constant: -4),
      field.centerYAnchor.constraint(equalTo: cell.centerYAnchor),
      people.centerYAnchor.constraint(equalTo: cell.centerYAnchor),
    ])
    return cell
  }

  private func rename(_ i: Int) {
    guard (outline.item(atRow: i) as? Row)?.board != nil,
          let field = (outline.view(atColumn: 0, row: i, makeIfNecessary: false) as? NSTableCellView)?.textField else { return }
    field.isEditable = true
    renaming = window?.makeFirstResponder(field) == true
  }

  func controlTextDidEndEditing(_ obj: Notification) {
    defer { renaming = false }
    guard let field = obj.object as? NSTextField, let id = field.identifier?.rawValue,
          let row = rows.flatMap(\.children).first(where: { $0.board?.id == id }), let b = row.board else { return }
    let title = field.stringValue.trimmingCharacters(in: .whitespacesAndNewlines)
    // the name as the rename began: one left alone keeps what someone else has made of it since
    if !title.isEmpty, title != b.title { row.group.store.renameBoard(b.id, title) }
  }

  @objc private func openClicked() {
    guard let id = (outline.item(atRow: outline.clickedRow) as? Row)?.board?.id else { return }
    Library.shared.open(id)
  }

  /// Edit → Delete, ⌫ in the list, the − button and the context menu.
  @objc func delete(_ sender: Any?) {
    window?.makeFirstResponder(outline)
    guard let row = selectedRow, let b = row.board, let window else { return NSSound.beep() }
    let alert = NSAlert()
    alert.messageText = "Delete “\(b.title)”?"
    alert.informativeText = row.group.space == nil
      ? "This can’t be undone." : "\(row.group.live?.othersOn(b.id) ?? "")It is deleted on every device in “\(row.group.name)”. This can’t be undone."
    alert.addButton(withTitle: "Delete").hasDestructiveAction = true
    alert.addButton(withTitle: "Cancel")
    alert.beginSheetModal(for: window) { response in
      guard response == .alertFirstButtonReturn else { return }
      MainActor.assumeIsolated {
        Library.shared.documents.first { $0.boardID == b.id }?.close()
        row.group.store.deleteBoard(b.id)
      }
    }
  }

  /// A board's Move to and Delete, or a space's Rename, Share and Leave; the clicked row is selected so they act on it.
  func menuNeedsUpdate(_ menu: NSMenu) {
    menu.removeAllItems()
    guard let row = outline.item(atRow: outline.clickedRow) as? Row else { return }
    select(row.group, board: row.board?.id)
    if let b = row.board {
      let targets = NSMenu()
      for g in Library.shared.spaces.groups where g !== row.group {
        let i = NSMenuItem(title: g.name, action: #selector(AppDelegate.moveBoard(_:)), keyEquivalent: "")
        i.representedObject = Move(board: b.id, group: g)
        targets.addItem(i)
      }
      let move = NSMenuItem(title: "Move to", action: nil, keyEquivalent: "")
      move.submenu = targets
      move.isEnabled = !targets.items.isEmpty
      menu.addItem(move)
      let delete = NSMenuItem(title: "Delete", action: #selector(delete(_:)), keyEquivalent: "")
      delete.target = self
      menu.addItem(delete)
    } else if row.group.space != nil {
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
private final class BoardList: NSOutlineView {
  var rename: (Int) -> Void = { _ in }
  var cancelled: () -> Void = {}
  private var pending: DispatchWorkItem?

  override func mouseDown(with event: NSEvent) {
    pending?.cancel()
    let p = convert(event.locationInWindow, from: nil), i = row(at: p)
    let name = (i < 0 ? nil : view(atColumn: 0, row: i, makeIfNecessary: false) as? NSTableCellView)?.textField
    let again = i == selectedRow && event.clickCount == 1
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
    if event.keyCode == 36 || event.keyCode == 76 { rename(selectedRow) } else { super.keyDown(with: event) }
  }

  /// Esc out of a rename, whose end AppKit tells no delegate.
  override func cancelOperation(_ sender: Any?) {
    super.cancelOperation(sender)
    cancelled()
  }
}

/// A row of the Boards window: its title and, for a board, the initials of whoever is on it.
private final class BoardCell: NSTableCellView {
  let people = NSTextField(labelWithString: "")
  var initials = NSAttributedString() { didSet { showInitials() } }
  override var backgroundStyle: NSView.BackgroundStyle { didSet { showInitials() } }

  /// In their colours, or on the selection's in the title's.
  private func showInitials() {
    let s = NSMutableAttributedString(attributedString: initials)
    if backgroundStyle == .emphasized {
      s.addAttribute(.foregroundColor, value: NSColor.alternateSelectedControlTextColor, range: NSRange(location: 0, length: s.length))
    }
    people.attributedStringValue = s
  }
}
