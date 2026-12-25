import AppKit
import BreezyKit

extension NSToolbarItem.Identifier {
  static let newLane = Self("newLane")
  static let people = Self("people")
  static let offline = Self("offline")
}

/// One board window: the toolbar, the scroll view with the canvas, the dot grid behind it and the
/// zoom capsule above.
final class BoardWindowController: NSWindowController, NSWindowDelegate, NSToolbarDelegate, NSMenuItemValidation {
  let boardID: String
  let canvas: CanvasView
  let scrollView = BoardScrollView()
  let zoomCapsule = ZoomCapsule()
  private var shownZoom: Int?
  let grid = GridView()
  private let people = NSStackView()
  private var shownPeople: [Person]?
  private var restored = false
  /// Whether its person has scrolled, zoomed, clicked, pressed a key, chosen a menu command or edited since it opened.
  var touched = false
  /// Of a board opened with nothing in it, until its first things come: going to them.
  private var onFirst: (() -> Void)?
  /// Keeps where the board is, once the view has been still a moment.
  private var keeping: DispatchWorkItem?
  let finder = BoardFinder()
  private lazy var finderClient = BoardFinderClient(canvas: canvas)

  init(model: BoardModel, boardID: String) {
    self.boardID = boardID
    canvas = CanvasView(model: model)
    let window = BoardWindow(
      contentRect: NSRect(x: 0, y: 0, width: 1200, height: 800),
      styleMask: [.titled, .closable, .miniaturizable, .resizable],
      backing: .buffered, defer: false)
    window.minSize = NSSize(width: 480, height: 320)
    super.init(window: window)
    window.delegate = self
    if model.board.cards.isEmpty && model.board.lanes.isEmpty {
      let left = Library.shared.places[boardID]
      onFirst = { [weak self] in self?.reopen(at: left) }
    }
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
    }

    scrollView.hasHorizontalScroller = true
    scrollView.hasVerticalScroller = true
    scrollView.autohidesScrollers = true
    scrollView.allowsMagnification = true
    scrollView.minMagnification = 0.25
    scrollView.maxMagnification = 2
    // AppKit's own rubber band, at the board's edge
    scrollView.horizontalScrollElasticity = .allowed
    scrollView.verticalScrollElasticity = .allowed
    // a board pans every way, as the web's does: AppKit takes a scroll along the axis it starts on only, by default
    scrollView.usesPredominantAxisScrolling = false
    scrollView.drawsBackground = false
    scrollView.contentView.drawsBackground = false
    scrollView.documentView = canvas
    let root = NSView()
    grid.autoresizingMask = [.width, .height]
    scrollView.autoresizingMask = [.width, .height]
    root.addSubview(grid)
    root.addSubview(scrollView)
    zoomCapsule.autoresizingMask = [.minXMargin, .maxXMargin, .minYMargin]
    root.addSubview(zoomCapsule)
    window.contentView = root
    grid.frame = root.bounds
    scrollView.frame = root.bounds
    // the board's margin is the view's, which it has from here on
    canvas.fitBoard()
    scrollView.contentView.postsBoundsChangedNotifications = true
    NotificationCenter.default.addObserver(
      self, selector: #selector(viewMoved), name: NSView.boundsDidChangeNotification, object: scrollView.contentView)
    for v in [canvas, grid] as [NSView] {
      v.postsFrameChangedNotifications = true
      NotificationCenter.default.addObserver(self, selector: #selector(updateGrid), name: NSView.frameDidChangeNotification, object: v)
    }
    // a scroller shown or hidden, a find bar, a resize: the view's size changes, which may not move its bounds
    scrollView.contentView.postsFrameChangedNotifications = true
    NotificationCenter.default.addObserver(
      self, selector: #selector(viewMoved), name: NSView.frameDidChangeNotification, object: scrollView.contentView)
    NotificationCenter.default.addObserver(
      self, selector: #selector(occlusionChanged), name: NSWindow.didChangeOcclusionStateNotification, object: window)
    scrollView.findBarPosition = .aboveContent
    finder.boardClient = finderClient
    finder.findBarContainer = scrollView
    finder.isIncrementalSearchingEnabled = true
    finder.incrementalSearchingShouldDimContentView = true
    NotificationCenter.default.addObserver(self, selector: #selector(showOffline), name: .syncStatusChanged, object: nil)
    window.onTouch = { [weak self] in self?.touched = true }
    NotificationCenter.default.addObserver(self, selector: #selector(menuChosen), name: NSMenu.willSendActionNotification, object: nil)
    window.beforeKey = { [weak self] e in
      self?.searchBeforeReturn(e)
      self?.selectFoundBeforeEsc(e)
    }
    window.beforePress = { [weak canvas] in canvas?.aim($0) }
    canvas.onBoardChange = { [weak self] in
      self?.finder.noteClientStringWillChange()
      self?.finderClient.invalidate()
    }
    DispatchQueue.main.async { [weak self] in
      guard let self else { return }
      // frames from the board's first placement on: the window's layout before it, a run-loop turn earlier, no frame
      // showed, and a row of it read as the zoom's flicker in every replayed stroke
      scrollView.frames = FrameRecorder(scrollView: scrollView, flight: canvas.core.flight)
      scrollView.frames?.fading = { [weak canvas = self.canvas] in Double(canvas?.host.layer?.animationKeys()?.count ?? 0) }
      if !restored { reopen(at: Library.shared.places[boardID]) }
      // from here on, a new zoom shows
      shownZoom = Self.percent(scrollView.magnification)
    }
  }

  required init?(coder: NSCoder) { fatalError() }

  /// Shows the board from world point `origin` at the top left, at `zoom`: past the board's margin too.
  func place(origin: NSPoint, zoom: CGFloat) {
    scrollView.magnification = zoom
    let clip = scrollView.contentView
    canvas.fitBoard(showing: NSRect(origin: origin, size: clip.bounds.size))
    clip.scroll(to: canvas.clipPoint(origin))
    scrollView.reflectScrolledClipView(clip)
    viewMoved()
  }

  /// Something came from elsewhere: the first things of a board opened empty, if out of sight, are gone to.
  func arrived() {
    guard let go = onFirst, !(canvas.board.cards.isEmpty && canvas.board.lanes.isEmpty) else { return }
    onFirst = nil
    if !touched && shown(here) == nil { go() }
  }

  /// Opens the board where this Mac left it, what was in the middle of its window in the middle of this one; fitted when
  /// it was never open here, or with nothing in sight there any more.
  func reopen(at left: Place?) {
    guard let left, let shown = shown(left) else { return fit() }
    place(origin: canvas.doc(shown.rect).origin, zoom: shown.zoom)
  }

  /// What the window shows of the board left at `p`; nil with no card or lane in sight.
  func shown(_ p: Place) -> (rect: Rect, zoom: Double)? {
    let s = scrollView.frame.size
    return p.shown(w: s.width, h: s.height, items: canvas.board.cards.map(canvas.frontRect) + canvas.board.lanes.map(\.rect))
  }

  /// Where the board is, by the scroll view's size: the clip view's changes as scrollers that take room come and go.
  private var here: Place {
    let z = scrollView.magnification, s = scrollView.frame.size, o = canvas.showing.origin
    return Place(x: o.x + s.width / 2 / z, y: o.y + s.height / 2 / z, zoom: z)
  }

  /// Keeps where the board is, if it moved since; not before its first placement.
  func keepPlace() {
    let now = here
    guard shownZoom != nil, Library.shared.places[boardID]?.isNear(now) != true else { return }
    Library.shared.places[boardID] = now
  }

  @objc private func menuChosen() { touched = true }

  /// Out of sight, the board keeps no card bitmaps: the app is meant to stay open in the
  /// background. They are drawn again when the window shows.
  @objc func occlusionChanged() {
    guard let window else { return }
    if window.occlusionState.contains(.visible) {
      canvas.needsLayout = true
    } else {
      canvas.releaseCards()
      malloc_zone_pressure_relief(nil, 0)
    }
  }

  static func percent(_ zoom: CGFloat) -> Int { Int((zoom * 100).rounded()) }

  @objc func viewMoved() {
    let z = Self.percent(scrollView.magnification)
    if let shown = shownZoom, shown != z {
      shownZoom = z
      showZoom(z)
    }
    updateGrid()
    // a zoom step moves the bounds more than once; the cards follow once, when the frame is laid out
    if planted("layout-each-move") { canvas.layoutCards() } else { canvas.needsLayout = true }
    window?.invalidateRestorableState()
    keeping?.cancel()
    let keep = DispatchWorkItem { [weak self] in self?.keepPlace() }
    keeping = keep
    DispatchQueue.main.asyncAfter(deadline: .now() + 0.5, execute: keep)
  }

  /// The dots and the paper where the board is now: as the view moves, and as the board or the window grows under it.
  @objc func updateGrid() {
    grid.update(origin: grid.convert(NSPoint.zero, from: canvas), zoom: scrollView.magnification,
                board: grid.convert(canvas.bounds, from: canvas))
  }

  /// The capsule sits at the top of the board, below the toolbar and any find bar.
  private func showZoom(_ z: Int) {
    guard let root = window?.contentView else { return }
    let clip = root.convert(scrollView.contentView.frame, from: scrollView)
    let s = ZoomCapsule.size
    zoomCapsule.frame = NSRect(x: (clip.midX - s.width / 2).rounded(), y: (clip.maxY - 12 - s.height).rounded(), width: s.width, height: s.height)
    zoomCapsule.show("\(z) %")
  }

  var centre: NSPoint {
    let r = scrollView.contentView.bounds
    return NSPoint(x: r.midX, y: r.midY)
  }

  /// Help ▸ That Looked Off: keeps the board's recording, with its last 30 s of frames, in
  /// ~/Library/Application Support/Breezy/looked-off, and sends it to its space's diag.php when it is in one.
  @objc func thatLookedOff(_ sender: Any?) {
    let r = canvas.core.flight.recording()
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
        canvas.core.flight.note(.life, "looked off", ["sent": .bool(ok)])
      }
    }
    if let window { alert.beginSheetModal(for: window) } else { alert.runModal() }
  }

  @objc func zoomIn(_ sender: Any?) { zoom(to: scrollView.magnification * 1.25) }
  @objc func zoomOut(_ sender: Any?) { zoom(to: scrollView.magnification / 1.25) }
  @objc func actualSize(_ sender: Any?) { zoom(to: 1) }

  /// Zooms about what is selected or written in, else, or with none of it in view, about the window's middle.
  private func zoom(to zoom: CGFloat) {
    let z = min(max(zoom, scrollView.minMagnification), scrollView.maxMagnification)
    // less what the find bar and the scrollers cover
    let v = canvas.showing, i = scrollView.contentView.contentInsets
    let view = Rect(x: v.minX + i.left, y: v.minY + i.top, w: v.width - i.left - i.right, h: v.height - i.top - i.bottom)
    let p = canvas.core.zoomPoint(in: view, by: z / scrollView.magnification, writing: canvas.editingID ?? canvas.renaming?.id)
    scrollView.springMagnification(to: z, centeredAt: p.map { canvas.clipPoint(NSPoint(x: $0.x, y: $0.y)) } ?? centre)
  }

  @objc func newLane(_ sender: Any?) { canvas.addLaneAtCentre() }

  /// What waits for this window to be gone to.
  var whenKey: [() -> Void] = []

  func windowDidBecomeKey(_ notification: Notification) {
    for show in whenKey { show() }
    whenKey = []
  }

  func window(_ window: NSWindow, willEncodeRestorableState state: NSCoder) {
    // in world points, as the clip view's move as the board grows; under keys of their own, which a build from before
    // the board was bounded does not read as its fixed document's points
    let o = canvas.showing.origin
    state.encode(Double(o.x), forKey: "worldX")
    state.encode(Double(o.y), forKey: "worldY")
    state.encode(Double(scrollView.magnification), forKey: "worldZoom")
    state.encode(boardID as NSString, forKey: "board")
  }

  func window(_ window: NSWindow, didDecodeRestorableState state: NSCoder) {
    guard state.containsValue(forKey: "worldX") else { return }
    restored = true
    place(origin: NSPoint(x: state.decodeDouble(forKey: "worldX"), y: state.decodeDouble(forKey: "worldY")),
          zoom: state.decodeDouble(forKey: "worldZoom"))
    if shown(here) == nil { fit() }
  }

  private var findField: NSTextView? {
    guard let editor = window?.firstResponder as? NSTextView,
          let field = editor.delegate as? NSView, let bar = scrollView.findBarView, field.isDescendant(of: bar) else { return nil }
    return editor
  }

  /// Esc in the find field selects the card or lane Find shows, as on the web; Done selects nothing. Read before AppKit
  /// closes the bar.
  private func selectFoundBeforeEsc(_ e: NSEvent) {
    guard e.keyCode == 53, let editor = findField, !editor.hasMarkedText(), let id = finderClient.shownID(holding: editor.string) else { return }
    canvas.selection = [id]
  }

  /// Return in the find bar searches the text it shows. The bar hands typing to the finder a few ms later, and a Return
  /// before then searched the previous text and dropped the typed one (#355), as keys queued behind a busy main thread
  /// would; told its text changed, the finder searches afresh.
  private func searchBeforeReturn(_ e: NSEvent) {
    guard e.keyCode == 36 || e.keyCode == 76, let editor = findField else { return }
    let shown = finder.incrementalMatchRanges.first.map {
      (finderClient.string as NSString).substring(with: $0.rangeValue).caseInsensitiveCompare(editor.string) == .orderedSame
    }
    canvas.core.flight.note(.decision, "find return", ["searched": .bool(shown == true)])
    if shown != true { finder.noteClientStringWillChange() }
  }

  /// Find, Find Next and Find Previous from the menu: a card's editor and a lane's name field take the standard action
  /// themselves, and did nothing with it (#712).
  @objc func findOnBoard(_ sender: Any?) { performTextFinderAction(sender) }

  override func performTextFinderAction(_ sender: Any?) {
    guard let tag = (sender as? NSValidatedUserInterfaceItem)?.tag, let action = NSTextFinder.Action(rawValue: tag) else { return }
    let writing = canvas.editing != nil || canvas.renaming != nil
    canvas.endEditing()
    // a name's field leaves the keyboard with the window
    if writing { window?.makeFirstResponder(canvas) }
    finder.performAction(action)
  }

  func validateMenuItem(_ item: NSMenuItem) -> Bool {
    if item.action == #selector(findOnBoard(_:)) || item.action == #selector(performTextFinderAction(_:)), let action = NSTextFinder.Action(rawValue: item.tag) {
      return finder.validateAction(action)
    }
    return true
  }

  /// Shows the whole board at no more than 100 %, or the origin when the board is empty.
  func fit() {
    var r = NSRect.null
    for c in canvas.board.cards { r = r.union(canvas.doc(canvas.frontRect(c))) }
    for l in canvas.board.lanes { r = r.union(canvas.doc(l.rect)) }
    let size = scrollView.contentView.bounds.size
    guard !r.isNull else {
      return place(origin: NSPoint(x: -size.width / 2, y: -size.height / 2), zoom: 1)
    }
    let pad = r.insetBy(dx: -48, dy: -48)
    scrollView.magnify(toFit: NSRect(origin: canvas.clipPoint(pad.origin), size: pad.size))
    if scrollView.magnification > 1 { scrollView.setMagnification(1, centeredAt: canvas.clipPoint(NSPoint(x: r.midX, y: r.midY))) }
    viewMoved()
  }

  // the space keeps New Lane from moving 2 pt as People beside it comes and goes; what comes left of both moves neither
  func toolbarDefaultItemIdentifiers(_ toolbar: NSToolbar) -> [NSToolbarItem.Identifier] { [.flexibleSpace, .offline, .people, .space, .newLane] }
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
      item.view = NSImageView()
      item.isBordered = false
      // in a window too narrow for all, it goes rather than New Lane
      item.visibilityPriority = .low
      show(offline: item)
      return item
    default:
      return nil
    }
  }

  /// The sign for a server out of reach, as the Boards window's bar and the Breezy menu say it.
  @objc private func showOffline() {
    if let item = window?.toolbar?.items.first(where: { $0.itemIdentifier == .offline }) { show(offline: item) }
  }

  private func show(offline item: NSToolbarItem) {
    let status = Library.shared.spaces.group(of: boardID)?.engine.status
    let away = status?.unreached == true ? status?.lines().first : nil
    item.isHidden = away == nil
    guard let away, let sign = item.view as? NSImageView else { return }
    sign.image = NSImage(systemSymbolName: "icloud.slash", accessibilityDescription: away)
    sign.contentTintColor = .secondaryLabelColor
    sign.toolTip = away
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

/// Scenarios keep their size on a screen smaller than it, so that what a case points at shows.
final class BoardWindow: NSWindow {
  /// Called with each event by which a person acts on the board, rather than passes over it.
  var onTouch: (() -> Void)?
  private static let touches: Set<NSEvent.EventType> = [
    .leftMouseDown, .rightMouseDown, .otherMouseDown, .keyDown, .scrollWheel, .magnify, .smartMagnify,
  ]

  /// Sees each key press before the window sends it to its first responder.
  var beforeKey: ((NSEvent) -> Void)?

  /// Sees each press before the window makes what it hits first responder, which ends an edit.
  var beforePress: ((NSEvent) -> Void)?

  override func sendEvent(_ event: NSEvent) {
    if Self.touches.contains(event.type) { onTouch?() }
    if event.type == .keyDown { beforeKey?(event) }
    if event.type == .leftMouseDown { beforePress?(event) }
    super.sendEvent(event)
  }

  override func constrainFrameRect(_ frameRect: NSRect, to screen: NSScreen?) -> NSRect {
    DebugLaunch.control != nil ? frameRect : super.constrainFrameRect(frameRect, to: screen)
  }
}
