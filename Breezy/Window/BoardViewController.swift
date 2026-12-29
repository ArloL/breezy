import AppKit
import BreezyKit

/// One board in a window: the scroll view with the canvas, the dot grid behind it, the zoom capsule above, and Find. A
/// window makes one for each board it shows.
final class BoardViewController: NSViewController {
  let boardID: String
  let canvas: CanvasView
  let scrollView = BoardScrollView()
  let zoomCapsule = ZoomCapsule()
  private var shownZoom: Int?
  let grid = GridView()
  let begin = BeginView()
  private(set) lazy var unseen = Unseen(self)
  /// Whether what the board has is here: its first sync since it opened is over, or it was made on this Mac.
  var fetched = false { didSet { sayBegin() } }
  private var restored = false
  /// Whether its person has scrolled, zoomed, clicked, pressed a key, chosen a menu command or edited since it opened.
  var touched = false
  /// Where it opens, and once it has, where it did.
  private var opened: Place?
  /// Of a board opened with nothing in it, until its first things come: going to them.
  private var onFirst: (() -> Void)?
  /// Keeps where the board is, once the view has been still a moment.
  private var keeping: DispatchWorkItem?
  let finder = BoardFinder()
  private lazy var finderClient = BoardFinderClient(canvas: canvas)

  init(model: BoardModel, boardID: String, at place: Place?) {
    self.boardID = boardID
    opened = place
    canvas = CanvasView(model: model)
    super.init(nibName: nil, bundle: nil)
    if model.board.cards.isEmpty && model.board.lanes.isEmpty {
      onFirst = { [weak self] in self?.reopen(at: place) }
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
  }

  required init?(coder: NSCoder) { fatalError() }

  override func loadView() {
    view = NSView()
    grid.autoresizingMask = [.width, .height]
    scrollView.autoresizingMask = [.width, .height]
    begin.autoresizingMask = [.width, .height]
    view.addSubview(grid)
    view.addSubview(begin)
    view.addSubview(scrollView)
    zoomCapsule.autoresizingMask = [.minXMargin, .maxXMargin, .minYMargin]
    view.addSubview(zoomCapsule)
    unseen.button.under = scrollView
    view.addSubview(unseen.button)
  }

  /// Fills its view, once a window has it, and follows what moves from then on.
  func fill() {
    grid.frame = view.bounds
    scrollView.frame = view.bounds
    begin.frame = view.bounds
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
    scrollView.findBarPosition = .aboveContent
    finder.boardClient = finderClient
    finder.findBarContainer = scrollView
    finder.isIncrementalSearchingEnabled = true
    finder.incrementalSearchingShouldDimContentView = true
    NotificationCenter.default.addObserver(self, selector: #selector(menuChosen), name: NSMenu.willSendActionNotification, object: nil)
    canvas.onBoardChange = { [weak self] in
      self?.finder.noteClientStringWillChange()
      self?.finderClient.invalidate()
      self?.sayBegin()
      self?.unseen.soon()
    }
    canvas.onPresence = { [weak self] in
      self?.sayBegin()
      self?.unseen.held()
    }
    NotificationCenter.default.addObserver(self, selector: #selector(sayBegin), name: .boardsChanged, object: nil)
    sayBegin()
  }

  /// Says which board it is and how to begin while nothing is on it, nor in the making by others.
  @objc private func sayBegin() {
    let shown = canvas.shown, empty = fetched && shown.cards.isEmpty && shown.lanes.isEmpty
    begin.board = empty ? Library.shared.spaces.group(of: boardID)?.store.title(of: boardID) : nil
  }

  /// Its first placement, in a window of its size, unless the window was restored.
  func start() {
    // frames from the board's first placement on: the window's layout before it, a run-loop turn earlier, no frame
    // showed, and a row of it read as the zoom's flicker in every replayed stroke
    scrollView.frames = FrameRecorder(scrollView: scrollView, flight: canvas.core.flight)
    scrollView.frames?.fading = { [weak canvas] in Double(canvas?.host.layer?.animationKeys()?.count ?? 0) }
    if !restored { reopen(at: opened) }
    opened = here
    // from here on, a new zoom shows
    shownZoom = Self.percent(scrollView.magnification)
    for name in [NSApplication.didBecomeActiveNotification, NSApplication.didResignActiveNotification] {
      NotificationCenter.default.addObserver(self, selector: #selector(comeOrGone), name: name, object: nil)
    }
    unseen.begin()
  }

  @objc private func comeOrGone() { unseen.begin() }

  /// The board's first sync since it opened here is done: with nothing in sight any more where it opened, it is fitted.
  func synced() {
    fetched = true
    if !touched, onFirst == nil, shownZoom != nil, let opened, here.isNear(opened), shown(opened) == nil { fit() }
  }

  /// Ends what goes on here and keeps its place, before its window closes or shows another board; nil before its first
  /// placement.
  func leave() -> Place? {
    unseen.end()
    canvas.endEditing()
    let back = canvas.wayBack.place
    canvas.wayBack.stay()
    // its window can go in mid-drag, and another on the board would find the drag still under way
    if canvas.drag != nil {
      canvas.core.cancel()
      canvas.dragCancelled()
    }
    // a display link keeps what it draws, and without a window never gets to its end
    canvas.stopPresence()
    canvas.stopTurning()
    canvas.stopEdgeScroll()
    scrollView.finishZoom()
    scrollView.stopSprings()
    // the pointer may still be over the board, and others would see it there on
    canvas.onPointer?(nil)
    let kept = back.map(place(at:)) ?? here
    keepPlace(kept)
    keeping?.cancel()
    // what its views do as they go moves no place
    defer { shownZoom = nil }
    return shownZoom == nil ? nil : kept
  }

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
  var here: Place { place(at: canvas.showing.origin, zoom: scrollView.magnification) }

  /// Where it opens again: where it is, or goes back to after writing.
  var kept: Place { canvas.wayBack.place.map(place(at:)) ?? here }

  private func place(at v: WayBack.View) -> Place { place(at: NSPoint(x: v.x, y: v.y), zoom: v.zoom) }

  private func place(at o: NSPoint, zoom z: CGFloat) -> Place {
    let s = scrollView.frame.size
    return Place(x: o.x + s.width / 2 / z, y: o.y + s.height / 2 / z, zoom: z)
  }

  /// Keeps where the board is, if it moved since; not before its first placement.
  func keepPlace() { keepPlace(kept) }

  private func keepPlace(_ now: Place) {
    guard shownZoom != nil, Library.shared.places[boardID]?.isNear(now) != true else { return }
    Library.shared.places[boardID] = now
  }

  @objc private func menuChosen() { touched = true }

  /// Shows the board as a window restored has it.
  func restore(origin: NSPoint, zoom: CGFloat) {
    restored = true
    place(origin: origin, zoom: zoom)
    if shown(here) == nil { fit() }
    opened = here
  }

  /// Out of sight, the board keeps no card bitmaps: the app is meant to stay open in the
  /// background. They are drawn again when the window shows.
  func occlusionChanged() {
    guard let window = view.window else { return }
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
    unseen.moved()
    // a zoom step moves the bounds more than once; the cards follow once, when the frame is laid out
    if planted("layout-each-move") { canvas.layoutCards() } else { canvas.needsLayout = true }
    view.window?.invalidateRestorableState()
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
    let clip = view.convert(scrollView.contentView.frame, from: scrollView)
    let s = ZoomCapsule.size
    zoomCapsule.frame = NSRect(x: (clip.midX - s.width / 2).rounded(), y: (clip.maxY - 12 - s.height).rounded(), width: s.width, height: s.height)
    zoomCapsule.show("\(z) %")
  }

  var centre: NSPoint {
    let r = scrollView.contentView.bounds
    return NSPoint(x: r.midX, y: r.midY)
  }

  /// Zooms about what is selected or written in, else, or with none of it in view, about the window's middle.
  func zoom(to zoom: CGFloat) {
    let z = min(max(zoom, scrollView.minMagnification), scrollView.maxMagnification)
    // less what the find bar and the scrollers cover
    let v = canvas.showing, i = scrollView.contentView.contentInsets
    let view = Rect(x: v.minX + i.left, y: v.minY + i.top, w: v.width - i.left - i.right, h: v.height - i.top - i.bottom)
    let p = canvas.core.zoomPoint(in: view, by: z / scrollView.magnification, writing: canvas.editingID ?? canvas.renaming?.id)
    scrollView.springMagnification(to: z, centeredAt: p.map { canvas.clipPoint(NSPoint(x: $0.x, y: $0.y)) } ?? centre)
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

  /// Sees each key press before the window's first responder does.
  func beforeKey(_ e: NSEvent) {
    searchBeforeReturn(e)
    selectFoundBeforeEsc(e)
  }

  private var findField: NSTextView? {
    guard let editor = view.window?.firstResponder as? NSTextView,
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

  func find(_ action: NSTextFinder.Action) {
    stopWriting()
    finder.performAction(action)
  }

  /// Leads to the next new card from the menu, also while one writes, which would keep the view with the card written on.
  func showNextNew() {
    stopWriting()
    unseen.next()
  }

  private func stopWriting() {
    let writing = canvas.editing != nil || canvas.renaming != nil
    canvas.endEditing()
    // a name's field leaves the keyboard with the window
    if writing { view.window?.makeFirstResponder(canvas) }
  }
}
