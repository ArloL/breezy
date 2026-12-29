import AppKit
import BreezyKit

extension NSToolbarItem.Identifier {
  static let newLane = Self("newLane")
  static let people = Self("people")
  static let offline = Self("offline")
}

/// One board window: its toolbar, the list of boards in its sidebar, and the board it shows, which can change
/// (`Library.open(_:in:)`) or be missing (`Library.boardless`).
final class BoardWindowController: NSWindowController, NSWindowDelegate, NSToolbarDelegate, NSMenuItemValidation, NSToolbarItemValidation, NSPopoverDelegate {
  private(set) var board: BoardViewController?
  var boardID: String? { board?.boardID }
  // the board's, for who comes by its document or has asked whether there is one
  var canvas: CanvasView { board!.canvas }
  var scrollView: BoardScrollView { board!.scrollView }
  var grid: GridView { board!.grid }
  var finder: BoardFinder { board!.finder }
  /// The steps of the board shown, or of a window with none. What is being done in another window on the board is done
  /// first, and so a step before the next.
  var history: BoardHistory {
    guard let canvas = board?.canvas else { return spare }
    canvas.model.act(canvas.core.view)
    return canvas.model.history
  }
  private let spare = BoardHistory()
  /// Where this window left each board it showed.
  var left: [String: Place] = [:]
  private(set) lazy var list = BoardsViewController(owner: self)
  private let split = NSSplitViewController()
  private let pane = BoardPane()
  private var sidebar: NSSplitViewItem!
  private var collapsing: NSKeyValueObservation?
  /// Whether the window has its size, by which a board is placed.
  private var sized = false
  private let people = NSStackView()
  private var shownPeople: [Person]?
  private(set) lazy var keptPopover = makeKeptPopover()
  let keptLine = NSTextField(labelWithString: "")
  private var keptEnd: DispatchWorkItem?
  /// When the popover began to close, by the system's uptime.
  private var keptClosed = -1.0

  init() {
    let window = BoardWindow(
      contentRect: NSRect(x: 0, y: 0, width: 1200, height: 800),
      // the sidebar goes up to the window's top; the board begins below the toolbar
      styleMask: [.titled, .closable, .miniaturizable, .resizable, .fullSizeContentView],
      backing: .buffered, defer: false)
    window.minSize = NSSize(width: 480, height: 320)
    super.init(window: window)
    sidebar = NSSplitViewItem(sidebarWithViewController: list)
    sidebar.minimumThickness = 200
    sidebar.maximumThickness = 400
    let shown = NSSplitViewItem(viewController: NSViewController())
    shown.viewController.view = pane
    shown.minimumThickness = 300
    split.splitViewItems = [sidebar, shown]
    // scripted checks have the board alone, whatever was left
    sidebar.isCollapsed = DebugLaunch.active
    if !DebugLaunch.active { split.splitView.autosaveName = "Boards" }
    window.contentViewController = split
    window.delegate = self
    let toolbar = NSToolbar(identifier: "board")
    toolbar.delegate = self
    toolbar.displayMode = .iconAndLabel
    window.toolbar = toolbar
    window.toolbarStyle = .unified
    // a new window fills the screen, short of the menu bar and the Dock; a restored one gets its
    // frame back afterwards, and scripted checks keep 1200 × 800 so their numbers stay comparable
    if !DebugLaunch.active, let screen = NSScreen.main {
      shouldCascadeWindows = false
      window.setFrame(screen.visibleFrame, display: false)
    } else {
      resize(board: NSSize(width: 1200, height: 800))
    }
    window.initialFirstResponder = list.outline
    NotificationCenter.default.addObserver(
      self, selector: #selector(occlusionChanged), name: NSWindow.didChangeOcclusionStateNotification, object: window)
    NotificationCenter.default.addObserver(self, selector: #selector(showOffline), name: .syncStatusChanged, object: nil)
    window.onTouch = { [weak self] in if self?.inList($0) == false { self?.board?.touched = true } }
    window.canvas = { [weak self] in self?.board?.canvas }
    window.beforeKey = { [weak self] in self?.board?.beforeKey($0) }
    window.beforePress = { [weak self] in
      self?.board?.canvas.aim($0)
      self?.list.aim($0)
    }
    collapsing = sidebar.observe(\.isCollapsed) { [weak self] _, _ in MainActor.assumeIsolated { self?.listToggled() } }
    NotificationCenter.default.addObserver(self, selector: #selector(closes), name: NSWindow.willCloseNotification, object: window)
    NotificationCenter.default.addObserver(self, selector: #selector(sayNoBoard), name: .boardsChanged, object: nil)
    sayNoBoard()
    // a restored window gets its size and place first
    DispatchQueue.main.async { [weak self] in
      self?.sized = true
      self?.board?.start()
    }
  }

  required init?(coder: NSCoder) { fatalError() }

  /// Shows board `new`, or none, in place of the one here, which has been left
  /// (`BoardViewController.leave`).
  func show(_ new: BoardViewController?) {
    guard let window else { return }
    let old = board
    board = new
    pane.board = new?.view
    // Tab goes from the list to the board and back
    list.lastKeyView.nextKeyView = new?.canvas ?? list.outline
    new?.canvas.nextKeyView = list.outline
    if let new {
      new.fill()
      if sized { new.start() }
    }
    old?.canvas.releaseCards()
    // with the keyboard in the old board, it goes to the new one; elsewhere in the window it stays
    if window.firstResponder === window { window.makeFirstResponder(new?.canvas ?? list.outline) }
    if new == nil {
      window.title = "Breezy"
      showPeople([])
      listShown = true
    }
    window.toolbar?.validateVisibleItems()
    window.invalidateRestorableState()
    showOffline()
    showNew()
    list.follow()
  }

  override func windowTitle(forDocumentDisplayName displayName: String) -> String { (document as? BoardDocument)?.title(of: self) ?? displayName }

  /// Says how to come by a board, for as long as none is shown.
  @objc private func sayNoBoard() {
    let any = Library.shared.spaces.groups.contains { !$0.store.boards.isEmpty }
    pane.none.stringValue = any ? "Choose a board, or press ⌘N for a new one" : "Press ⌘N for a new board"
  }

  var listShown: Bool {
    get { !sidebar.isCollapsed }
    set { if sidebar.isCollapsed == newValue { sidebar.isCollapsed = !newValue } }
  }

  /// ⇧⌘B and View ▸ Show Boards: the list gets the keyboard with it, unless something is being written.
  @objc func toggleBoards(_ sender: Any?) {
    toggleSidebar(sender)
    if listShown, !(window?.firstResponder is NSTextView) { window?.makeFirstResponder(list.outline) }
  }

  /// The toolbar's button.
  @objc func toggleSidebar(_ sender: Any?) { split.toggleSidebar(sender) }

  private func listToggled() {
    if !listShown {
      list.endRename()
      if list.outline.focused { window?.makeFirstResponder(board?.canvas) }
    }
    showNew()
    window?.invalidateRestorableState()
    Library.shared.updateLive()
  }

  /// Whether `event` goes to the list rather than the board.
  private func inList(_ event: NSEvent) -> Bool {
    if event.type == .keyDown { return list.outline.focused }
    return listShown && list.view.convert(list.view.bounds, to: nil).contains(event.locationInWindow)
  }

  /// Gives the window the size at which the board has `size`, the list closed.
  func resize(board size: NSSize) {
    guard let window else { return }
    window.setContentSize(NSSize(width: size.width, height: size.height + window.frame.height - window.contentLayoutRect.height))
  }

  /// Gives the window, new, the size of `other`, down and right of it as AppKit cascades, clear of `all`, and less what
  /// would go past the screen.
  func cascade(from other: NSWindow, clearOf all: [NSWindow]) {
    guard let window, let area = (other.screen ?? .main)?.visibleFrame else { return }
    shouldCascadeWindows = false
    let top = { (w: NSWindow) in NSPoint(x: w.frame.minX, y: w.frame.maxY) }
    // where the next one would go; it moves none
    var at = other.cascadeTopLeft(from: .zero)
    let step = NSSize(width: at.x - top(other).x, height: at.y - top(other).y)
    while all.contains(where: { abs(top($0).x - at.x) < 1 && abs(top($0).y - at.y) < 1 }) {
      at.x += step.width
      at.y += step.height
    }
    at = NSPoint(x: max(at.x, area.minX), y: min(at.y, area.maxY))
    if area.maxX - at.x < window.minSize.width || at.y - area.minY < window.minSize.height { at = NSPoint(x: area.minX, y: area.maxY) }
    let size = NSSize(width: min(other.frame.width, area.maxX - at.x), height: min(other.frame.height, at.y - area.minY))
    window.setFrame(NSRect(x: at.x, y: at.y - size.height, width: size.width, height: size.height), display: false)
    // the board is placed by its size next turn, which on macOS 26 can come before AppKit's own layout
    window.layoutIfNeeded()
  }

  @objc private func occlusionChanged() { board?.occlusionChanged() }

  // by a name of its own: AppKit's controller has a windowWillClose of its own, which closes the document
  @objc private func closes() {
    // a board's name being typed
    list.endRename()
    Library.shared.closed(self)
  }

  func place(origin: NSPoint, zoom: CGFloat) { board?.place(origin: origin, zoom: zoom) }

  /// Help ▸ That Looked Off: keeps the board's recording, with its last 30 s of frames, in
  /// ~/Library/Application Support/Breezy/looked-off, and sends it to its space's diag.php when it is in one.
  @objc func thatLookedOff(_ sender: Any?) {
    guard board != nil else { return }
    let flight = canvas.core.flight, r = flight.recording()
    let dir = DebugLaunch.lookedOffDirectory
    let file = try? LookedOff.keep(r, in: dir)
    let invite = (document as? BoardDocument).flatMap { Library.shared.spaces.group(of: $0.boardID) }?.store.invite
    let alert = NSAlert()
    alert.messageText = file == nil ? "Couldn’t keep what happened" : "Kept the last 30 seconds"
    alert.informativeText = file?.path ?? "Nothing could be written to \(dir.path)."
    if let req = LookedOff.request(r, invite: invite) {
      alert.informativeText += "\nSending it to the space’s server…"
      Task {
        let ok = ((try? await URLSession.shared.data(for: req))?.1 as? HTTPURLResponse)?.statusCode == 200
        flight.note(.life, "looked off", ["sent": .bool(ok)])
      }
    }
    if let window { alert.beginSheetModal(for: window) } else { alert.runModal() }
  }

  @objc func zoomIn(_ sender: Any?) { board?.zoom(to: scrollView.magnification * 1.25) }
  @objc func zoomOut(_ sender: Any?) { board?.zoom(to: scrollView.magnification / 1.25) }
  @objc func actualSize(_ sender: Any?) { board?.zoom(to: 1) }

  /// File's commands for the board shown, as the list's own menu has them for any.
  @objc func openInNewWindow(_ sender: Any?) { boardID.map { Library.shared.openBeside(self, $0) } }
  @objc func renameBoard(_ sender: Any?) {
    guard let boardID else { return }
    listShown = true
    // the list, not seen till now, has no rows to write in
    window?.layoutIfNeeded()
    list.rename(boardID)
  }

  @objc func showNextNew(_ sender: Any?) { board?.showNextNew() }
  @objc func newLane(_ sender: Any?) { board?.canvas.addLaneAtCentre() }
  @objc func newCard(_ sender: Any?) { board?.canvas.addCard() }
  @objc func turnOver(_ sender: Any?) { board?.canvas.core.turnSelected() }
  @objc func edit(_ sender: Any?) { board?.canvas.write() }
  /// Moves the card selected the way that is the menu item's tag.
  @objc func moveCard(_ sender: NSMenuItem) { Way(rawValue: sender.tag).map { board?.canvas.move($0) } }
  /// ⌘V with the keyboard in the list of boards: as if one had clicked the board first.
  @objc func paste(_ sender: Any?) {
    guard let canvas = board?.canvas else { return }
    window?.makeFirstResponder(canvas)
    canvas.paste(sender)
  }
  /// Gives the cards selected the colour that is the menu item's tag.
  @objc func colour(_ sender: NSMenuItem) { board?.canvas.setColor(sender.tag) }

  /// What waits for this window to be gone to.
  var whenKey: [() -> Void] = []

  func windowWillReturnUndoManager(_ window: NSWindow) -> UndoManager? { (board?.canvas.model.history ?? spare).undoManager }

  func windowDidBecomeKey(_ notification: Notification) {
    if let boardID { Library.shared.shownLast = boardID }
    (document as? BoardDocument)?.front = self
    board?.canvas.ringsChanged()
    // what is in view here is now looked at
    board?.unseen.soon()
    for show in whenKey { show() }
    whenKey = []
  }

  func windowDidResignKey(_ notification: Notification) { board?.canvas.ringsChanged() }

  func window(_ window: NSWindow, willEncodeRestorableState state: NSCoder) {
    guard let boardID else { return }
    // in world points, as the clip view's move as the board grows; under keys of their own, which a build from before
    // the board was bounded does not read as its fixed document's points
    let o = canvas.showing.origin, back = canvas.wayBack.place
    state.encode(back?.x ?? Double(o.x), forKey: "worldX")
    state.encode(back?.y ?? Double(o.y), forKey: "worldY")
    state.encode(back?.zoom ?? Double(scrollView.magnification), forKey: "worldZoom")
    state.encode(boardID as NSString, forKey: "board")
    state.encode(listShown, forKey: "listShown")
    state.encode(Double(list.view.frame.width), forKey: "listWidth")
  }

  func window(_ window: NSWindow, didDecodeRestorableState state: NSCoder) {
    // before the board's place, as its width follows
    if state.containsValue(forKey: "listShown") {
      listShown = state.decodeBool(forKey: "listShown")
      if listShown { split.splitView.setPosition(state.decodeDouble(forKey: "listWidth"), ofDividerAt: 0) }
    }
    guard state.containsValue(forKey: "worldX") else { return }
    board?.restore(origin: NSPoint(x: state.decodeDouble(forKey: "worldX"), y: state.decodeDouble(forKey: "worldY")),
                  zoom: state.decodeDouble(forKey: "worldZoom"))
  }

  /// Find, Find Next and Find Previous from the menu: a card's editor and a lane's name field take the standard action
  /// themselves, and did nothing with it (#712).
  @objc func findOnBoard(_ sender: Any?) { performTextFinderAction(sender) }

  override func performTextFinderAction(_ sender: Any?) {
    guard let tag = (sender as? NSValidatedUserInterfaceItem)?.tag, let action = NSTextFinder.Action(rawValue: tag) else { return }
    board?.find(action)
  }

  func validateToolbarItem(_ item: NSToolbarItem) -> Bool { item.itemIdentifier != .newLane || board != nil }

  func validateMenuItem(_ item: NSMenuItem) -> Bool {
    if item.action == #selector(toggleBoards(_:)) {
      item.title = listShown ? "Hide Boards" : "Show Boards"
      return true
    }
    // all else is done to the board
    guard board != nil else { return false }
    if item.action == #selector(findOnBoard(_:)) || item.action == #selector(performTextFinderAction(_:)), let action = NSTextFinder.Action(rawValue: item.tag) {
      return finder.validateAction(action)
    }
    if item.action == #selector(edit(_:)) {
      item.title = canvas.selectedLane == nil ? "Edit Card" : "Rename Lane"
      return canvas.canWrite
    }
    if item.action == #selector(moveCard(_:)) { return Way(rawValue: item.tag).map(canvas.core.canMove) == true }
    if item.action == #selector(paste(_:)) { return canvas.canPaste }
    if item.action == #selector(showNextNew(_:)) { return board?.unseen.leads == true }
    if item.action == #selector(turnOver(_:)) { return !canvas.writing && canvas.drag == nil && (canvas.core.selectedCard ?? canvas.turned) != nil }
    if item.action == #selector(colour(_:)) {
      let colours = canvas.colours(of: canvas.selection)
      item.state = canvas.mark(item.tag, among: colours)
      return !canvas.writing && !colours.isEmpty
    }
    return true
  }

  // the space keeps New Lane from moving 2 pt as People beside it comes and goes; what comes left of both moves neither
  func toolbarDefaultItemIdentifiers(_ toolbar: NSToolbar) -> [NSToolbarItem.Identifier] { [.toggleSidebar, .sidebarTrackingSeparator, .flexibleSpace, .offline, .people, .space, .newLane] }
  func toolbarAllowedItemIdentifiers(_ toolbar: NSToolbar) -> [NSToolbarItem.Identifier] { toolbarDefaultItemIdentifiers(toolbar) }

  func toolbar(_ toolbar: NSToolbar, itemForItemIdentifier id: NSToolbarItem.Identifier, willBeInsertedIntoToolbar flag: Bool) -> NSToolbarItem? {
    switch id {
    case .newLane:
      let item = NSToolbarItem(itemIdentifier: id)
      item.label = "New Lane"
      item.image = NSImage(systemSymbolName: "rectangle.split.3x1", accessibilityDescription: "New Lane")
      item.toolTip = "New lane (L)"
      item.isBordered = true
      item.target = self
      item.action = #selector(newLane(_:))
      return item
    case .people:
      let item = NSToolbarItem(itemIdentifier: id)
      item.label = "People"
      // not merely an empty label: macOS 26 shows VoiceOver the label, a text without a name then
      item.isHidden = people.views.isEmpty
      people.spacing = 4
      item.view = people
      // no glass behind what isn't a button
      item.isBordered = false
      return item
    case .offline:
      let item = NSToolbarItem(itemIdentifier: id)
      item.label = "Offline"
      item.isBordered = false
      item.target = self
      item.action = #selector(sayKept(_:))
      // in a window too narrow for all, it goes rather than New Lane
      item.visibilityPriority = .low
      show(offline: item)
      return item
    default:
      return nil
    }
  }

  /// A dot on the sidebar's button while the list, which would say where, is closed: something is new on another board.
  func showNew() {
    guard #available(macOS 26, *), let item = window?.toolbar?.items.first(where: { $0.itemIdentifier == .toggleSidebar }) else { return }
    let there = !listShown && Library.shared.newElsewhere(than: boardID)
    if (item.badge != nil) != there { item.badge = there ? .indicator : nil }
  }

  /// The sign for a server out of reach, as the list's bar and the Breezy menu say it.
  @objc private func showOffline() {
    if let item = window?.toolbar?.items.first(where: { $0.itemIdentifier == .offline }) { show(offline: item) }
  }

  private func show(offline item: NSToolbarItem) {
    let status = boardID.flatMap { Library.shared.spaces.group(of: $0) }?.engine.status
    let away = status?.unreached == true ? status?.lines().first : nil
    item.isHidden = away == nil
    if keptLine.stringValue != status?.kept { keptPopover.close() }
    guard let away else { return }
    item.image = NSImage(systemSymbolName: "icloud.slash", accessibilityDescription: away)?
      // smaller than a button's: it is a sign first
      .withSymbolConfiguration(.init(pointSize: 13, weight: .regular))
    item.toolTip = away
  }

  /// Says at the sign what becomes of what is written while the server is out of reach, until the next click or 6 s later.
  @objc private func sayKept(_ sender: Any?) {
    // the press that closed it was on the sign
    if ProcessInfo.processInfo.systemUptime - keptClosed < 0.3 { return }
    guard let item = window?.toolbar?.items.first(where: { $0.itemIdentifier == .offline }), !item.isHidden,
      let line = boardID.flatMap({ Library.shared.spaces.group(of: $0) })?.engine.status.kept
    else { return }
    keptLine.stringValue = line
    keptPopover.show(relativeTo: item)
    NSAccessibility.post(element: NSApp as Any, notification: .announcementRequested, userInfo: [.announcement: line, .priority: NSAccessibilityPriorityLevel.high.rawValue])
    keptEnd?.cancel()
    let end = DispatchWorkItem { [weak self] in MainActor.assumeIsolated { self?.keptPopover.close() } }
    keptEnd = end
    DispatchQueue.main.asyncAfter(deadline: .now() + 6, execute: end)
  }

  func popoverWillClose(_ notification: Notification) { keptClosed = ProcessInfo.processInfo.systemUptime }

  private func makeKeptPopover() -> NSPopover {
    let view = NSView(), popover = NSPopover()
    keptLine.translatesAutoresizingMaskIntoConstraints = false
    view.addSubview(keptLine)
    NSLayoutConstraint.activate([
      keptLine.leadingAnchor.constraint(equalTo: view.leadingAnchor, constant: 14), keptLine.trailingAnchor.constraint(equalTo: view.trailingAnchor, constant: -14),
      keptLine.topAnchor.constraint(equalTo: view.topAnchor, constant: 10), keptLine.bottomAnchor.constraint(equalTo: view.bottomAnchor, constant: -10),
    ])
    let content = NSViewController()
    content.view = view
    popover.contentViewController = content
    popover.behavior = .transient
    popover.delegate = self
    return popover
  }

  /// The initials of the others on this board, in their colours.
  func showPeople(_ list: [Person]) {
    guard list != shownPeople else { return }
    shownPeople = list
    people.setViews(list.map { p in
      let f = NSTextField(labelWithString: p.initials)
      f.font = .systemFont(ofSize: p.initials.count > 1 ? 9 : 11, weight: .semibold)
      f.textColor = .white
      f.toolTip = p.name
      f.translatesAutoresizingMaskIntoConstraints = false
      // the circle is the label's parent: a label's own frame is wider than its constraints say, and its text sits at the top
      let badge = NSView()
      badge.wantsLayer = true
      badge.layer?.backgroundColor = p.nsColour.cgColor
      badge.layer?.cornerRadius = 11
      badge.toolTip = p.name
      badge.addSubview(f)
      NSLayoutConstraint.activate([
        badge.widthAnchor.constraint(equalToConstant: 22), badge.heightAnchor.constraint(equalToConstant: 22),
        f.centerXAnchor.constraint(equalTo: badge.centerXAnchor), f.centerYAnchor.constraint(equalTo: badge.centerYAnchor),
      ])
      return badge
    }, in: .leading)
    window?.toolbar?.items.first { $0.itemIdentifier == .people }?.isHidden = list.isEmpty
  }
}

/// Right of the sidebar and below the toolbar: the board, or a line saying that there is none.
final class BoardPane: NSView {
  var board: NSView? {
    didSet {
      oldValue?.removeFromSuperview()
      none.isHidden = board != nil
      guard let board else { return }
      // the window has its size at once, not only after its next layout
      window?.layoutIfNeeded()
      board.frame = safeAreaRect
      addSubview(board)
    }
  }
  let none = NSTextField(labelWithString: "")

  override init(frame: NSRect) {
    super.init(frame: frame)
    none.textColor = .secondaryLabelColor
    none.font = .systemFont(ofSize: NSFont.systemFontSize)
    none.lineBreakMode = .byTruncatingTail
    none.setContentCompressionResistancePriority(.defaultLow, for: .horizontal)
    none.translatesAutoresizingMaskIntoConstraints = false
    addSubview(none)
    NSLayoutConstraint.activate([
      none.centerXAnchor.constraint(equalTo: safeAreaLayoutGuide.centerXAnchor),
      none.centerYAnchor.constraint(equalTo: safeAreaLayoutGuide.centerYAnchor),
      none.widthAnchor.constraint(lessThanOrEqualTo: safeAreaLayoutGuide.widthAnchor, constant: -40),
    ])
  }

  required init?(coder: NSCoder) { fatalError() }

  override func layout() {
    super.layout()
    if let board, board.frame != safeAreaRect { board.frame = safeAreaRect }
  }
}

/// Scenarios keep their size on a screen smaller than it, so that what a case points at shows.
final class BoardWindow: NSWindow {
  /// Called with each event by which a person acts on the board, rather than passes over it.
  var onTouch: ((NSEvent) -> Void)?
  private static let touches: Set<NSEvent.EventType> = [
    .leftMouseDown, .rightMouseDown, .otherMouseDown, .keyDown, .scrollWheel, .magnify, .smartMagnify,
  ]

  /// Sees each key press before the window sends it to its first responder.
  var beforeKey: ((NSEvent) -> Void)?

  /// Sees each press before the window makes what it hits first responder, which ends an edit.
  var beforePress: ((NSEvent) -> Void)?

  override func sendEvent(_ event: NSEvent) {
    if Self.touches.contains(event.type) { onTouch?(event) }
    if event.type == .keyDown { beforeKey?(event) }
    if event.type == .leftMouseDown { beforePress?(event) }
    super.sendEvent(event)
  }

  /// The board shown here.
  var canvas: (() -> CanvasView?)?

  /// The board, when ⌘Z here goes to its steps, not to what is typed.
  private var stepping: CanvasView? {
    guard let c = canvas?(), firstResponder?.undoManager === c.model.undoManager else { return nil }
    return c
  }

  @objc(undo:) func undo(_ sender: Any?) { step(#selector(undo(_:)), sender) }
  @objc(redo:) func redo(_ sender: Any?) { step(#selector(redo(_:)), sender) }

  /// AppKit's own `action`, once what goes on in another window on the board has made its step.
  private func step(_ action: Selector, _ sender: Any?) {
    if let c = stepping { c.model.act(c.core.view) }
    typealias Action = @convention(c) (AnyObject, Selector, Any?) -> Void
    unsafeBitCast(class_getMethodImplementation(NSWindow.self, action), to: Action.self)(self, action, sender)
  }

  override func validateMenuItem(_ item: NSMenuItem) -> Bool {
    let on = super.validateMenuItem(item)
    guard let c = stepping, let name = c.model.unfinished(besides: c.core.view) else { return on }
    switch item.action {
    case #selector(undo(_:)): item.title = c.model.undoManager.undoMenuTitle(forUndoActionName: name)
    case #selector(redo(_:)):
      item.title = c.model.undoManager.redoMenuTitle(forUndoActionName: "")
      return false
    default: return on
    }
    return true
  }

  override func constrainFrameRect(_ frameRect: NSRect, to screen: NSScreen?) -> NSRect {
    DebugLaunch.control != nil ? frameRect : super.constrainFrameRect(frameRect, to: screen)
  }
}
