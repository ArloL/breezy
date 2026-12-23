import AppKit
import BreezyKit
import IOSurface

/// The scroll view's document view: draws the board held by `model` and turns pointer and key
/// input into changes on it. Its bounds are the board, in world coordinates, as stored in the board: as the board grows
/// or shrinks at its left or top, its frame does and what it holds stays put.
final class CanvasView: NSView, NSTextViewDelegate, NSTextFieldDelegate {
  let model: BoardModel
  /// What a press, drag and release do; this view turns events into calls on it and draws what it holds.
  let core: CanvasCore
  var board: Board { model.board }
  /// The lanes made here since the board opened: the next goes right of the last still there.
  var madeLanes: [String] = []
  /// Called after every board change, for the find bar.
  var onBoardChange: (() -> Void)?

  var selection: Set<String> {
    get { core.selection }
    set { core.selection = newValue }
  }
  var turned: String? {
    get { core.turned }
    set { core.turned = newValue }
  }
  var raised: Set<String> { core.raised }
  var held: Grip { core.held }
  /// Cards just added to the board, which grow in when they first show.
  var appearing: Set<String> = []
  var heights: [String: Double] = [:]
  var cardLayers: [String: CardLayer] = [:]
  var pool: [CardLayer] = []
  var laneViews: [String: LaneView] = [:]
  let host = CardHostView()
  let marquee = NSView()
  var editing: CardEditing?
  var renaming: (id: String, field: LaneNameField)?
  var editingID: String? { editing?.id }
  var drag: Drag? { core.drag }
  /// What the press under way takes.
  var aimed: Hit?
  /// Where the pointer is during a drag, in window coordinates.
  var dragPoint: NSPoint?
  /// Whether the pointer shows the hand it has over a link.
  var hand = false
  var edgeScrolling: (link: CADisplayLink, since: CFTimeInterval, last: CFTimeInterval)?
  /// Each card turning: how far it is from its front, 0, to its back, 1, and how fast it goes there; with reduced motion
  /// only its faces fade.
  var turns: [String: (p: Double, v: Double, to: Double, fade: Bool)] = [:]
  var turnLink: (link: CADisplayLink, last: CFTimeInterval)?
  /// The card under the pointer, for Space.
  var hovered: String? { core.hovered }
  /// Brings cards to the exact scale once a zoom has settled.
  var settling: DispatchWorkItem?
  /// The zoom of the last layout pass; when it changes, a zoom is under way.
  var laidOutZoom: CGFloat?
  /// The elements last handed out, kept alive while assistive apps query them.
  var accessibilityElements: [NSAccessibilityElement] = []
  /// What others do on this board.
  var presence = CanvasPresence() {
    willSet { if newValue != presence { stood = editingPlace() } }
    didSet { if presence != oldValue { presenceChanged(from: oldValue) } }
  }
  /// Where the card one writes in was drawn before `presence` changed.
  private var stood: NSRect?
  let presenceView = PresenceView()
  /// Others' presence as it shows now, and whether it still moves; asked each frame while it does.
  var presenceNow: (() -> (CanvasPresence, Bool)?)?
  private var presenceLink: CADisplayLink?
  var animatingPresence: Bool { presenceLink != nil }

  /// Draws others' cursors and live edits each frame until they stop moving.
  func animatePresence() {
    guard presenceLink == nil, window != nil else { return }
    let link = displayLink(target: self, selector: #selector(presenceFrame))
    link.add(to: .main, forMode: .common)
    presenceLink = link
  }

  @objc private func presenceFrame(_ link: CADisplayLink) {
    guard let now = presenceNow?() else { return stopPresence() }
    presence = now.0
    if !now.1 { stopPresence() }
  }

  func stopPresence() {
    presenceLink?.invalidate()
    presenceLink = nil
  }

  /// Heights of cards whose text others are typing, as drawn.
  var overlayHeights: [String: Double] = [:]
  /// What the canvas draws: the board, with others' live edits over it.
  var shown: Board { core.drawn() }
  /// This Mac's pointer over the board, in world points; nil when it left.
  var onPointer: ((NSPoint?) -> Void)?
  /// After the selection changes, for others to see.
  var onSelection: (() -> Void)?
  /// Asks the space to hold these ids for the gesture starting.
  var hold: ((Set<String>) -> Void)?
  /// What the pointer holds moved off the grid while the board stayed put, for others to see.
  var onFloat: (() -> Void)?

  /// How far what the pointer holds floats off the grid, as this Mac draws it.
  var floating: Records.Floating? { core.floating }
  /// The last reveal noted, to note the next only when it decides otherwise, not on every key.
  var revealed = ""
  /// What the view showed, which the board takes in as the web app's does.
  var reach = BoardBounds()
  /// While the board's bounds and the scroll position move together, the clip view takes them as they are.
  private(set) var rebasing = false

  init(model: BoardModel) {
    self.model = model
    core = CanvasCore(model: model)
    // which Mac and build, as a web page's recording says which browser
    let info = ProcessInfo.processInfo, screen = NSScreen.main?.frame.size ?? .zero
    core.flight.context([
      "ua": .string("Breezy for Mac on macOS \(info.operatingSystemVersionString)"),
      "screen": .array([.number(screen.width), .number(screen.height)]),
      "dpr": .number(Double(NSScreen.main?.backingScaleFactor ?? 1)),
      "version": .string(Bundle.main.object(forInfoDictionaryKey: "CFBundleShortVersionString") as? String ?? "dev"),
    ])
    super.init(frame: .zero)
    host.frame = bounds
    addSubview(host)
    marquee.wantsLayer = true
    marquee.layer?.borderWidth = 1
    marquee.isHidden = true
    addSubview(marquee)
    presenceView.frame = bounds
    addSubview(presenceView)
    addTrackingArea(NSTrackingArea(rect: .zero, options: [.mouseMoved, .mouseEnteredAndExited, .activeAlways, .inVisibleRect], owner: self))
    model.onChange = { [weak self] before in self?.boardChanged(from: before) }
    core.taken = { [unowned self] in Set(presence.taken.keys) }
    core.shown = { [unowned self] in shown }
    core.overlay = { [unowned self] in presence.overlay }
    core.tallOf = { [unowned self] in overlayHeights[$0.id] ?? Double(TextMetrics.frontHeight($0.text, width: CGFloat($0.w))) }
    core.zoom = { [unowned self] in Double(zoom) }
    core.heightOf = { [unowned self] in height($0) }
    core.drawnRect = { [unowned self] in drawnRect($0) }
    core.turn = { [unowned self] in turn($0) }
    core.onDoubleClick = { [unowned self] in doubleClick(at: NSPoint(x: $0.x, y: $0.y)) }
    core.editing = { [unowned self] in editing != nil || renaming != nil }
    core.linkAt = { [unowned self] in link(on: $0, at: NSPoint(x: $1.x, y: $1.y)) }
    core.openLink = { if let u = Link.web($0) { NSWorkspace.shared.open(u) } }
    core.hold = { [unowned self] in hold?($0) }
    core.onSelection = { [unowned self] in
      for (id, v) in laneViews { v.selected = selection.contains(id) }
      layoutCards()
      onSelection?()
    }
    core.onFloat = { [unowned self] in
      placeLanes()
      layoutCards()
      onFloat?()
    }
    core.onLand = { NSHapticFeedbackManager.defaultPerformer.perform(.alignment, performanceTime: .now) }
    core.onLaneDrop = { [unowned self] in followDrop($0, from: $1) }
    core.camera = { [unowned self] in
      guard enclosingScrollView != nil else { return Scene.Camera(x: 0, y: 0, zoom: 1) }
      let z = Double(zoom), s = showing
      return Scene.Camera(x: -Double(s.minX) * z, y: -Double(s.minY) * z, zoom: z)
    }
    sync()
  }

  required init?(coder: NSCoder) { fatalError() }

  override var isFlipped: Bool { true }
  override var acceptsFirstResponder: Bool { true }
  /// A click that brings the window forward does what any does, but opens no link.
  override func acceptsFirstMouse(for event: NSEvent?) -> Bool {
    aimed?.link = nil
    return true
  }

  override func viewDidMoveToWindow() {
    super.viewDidMoveToWindow()
    if window == nil { stopPresence() }
  }

  var zoom: CGFloat { enclosingScrollView?.magnification ?? 1 }

  // MARK: geometry

  func world(_ event: NSEvent) -> NSPoint { world(at: event.locationInWindow) }

  func world(at windowPoint: NSPoint) -> NSPoint { convert(windowPoint, from: nil) }

  func doc(_ r: Rect) -> NSRect { NSRect(x: r.x, y: r.y, width: r.w, height: r.h) }

  /// What the scroll view shows, in world points: past the board's edge too, while it is pulled there.
  var showing: NSRect {
    guard let clip = enclosingScrollView?.contentView else { return visibleRect }
    return convert(clip.bounds, from: clip)
  }

  /// Where the scroll view's clip view puts world point `p`, as its scroll position.
  func clipPoint(_ p: NSPoint) -> NSPoint {
    NSPoint(x: p.x - bounds.minX + frame.minX, y: p.y - bounds.minY + frame.minY)
  }

  // MARK: the board's edge

  /// The board, as far as its cards and lanes, the margin, and what the view showed.
  /// The board as its cards and lanes and their margin make it, whatever the view showed: what the scrollers measure.
  var steadyBoard: NSRect {
    let content = BoardBounds.extent(board.cards.map(drawnRect) + board.lanes.map(\.rect))
    let b = BoardBounds.board(content, seen: nil).outward
    return NSRect(x: b.x, y: b.y, width: b.w, height: b.h)
  }

  /// What the cards and lanes span, as `fitBoard` last measured them.
  private var content = Rect(x: 0, y: 0, w: 0, h: 0)
  /// How often they were measured, for the bounded-board check.
  private(set) var measures = 0

  func reachedBoard(measuring: Bool = true) -> NSRect {
    if measuring {
      content = BoardBounds.extent(board.cards.map(drawnRect) + board.lanes.map(\.rect))
      measures += 1
    }
    let b = reach.board(content)
    return NSRect(x: b.x, y: b.y, width: b.w, height: b.h)
  }

  /// The view came to rest showing `shown`, in world points, by default what it shows now: the board keeps that and
  /// lets go of what it showed before, as the web app's does when a scroll ends. Not where AppKit would settle it: for
  /// a document smaller than the view that is its top left, wherever the view is.
  func rest(_ shown: NSRect? = nil) {
    guard let sv = enclosingScrollView else { return }
    var r = shown ?? showing
    // as far as the view without scrollers that take room: a board sized to the view with them hid them, the view
    // grew, the board with it, and they came back, every 125 ms for good; overlay scrollers take none
    if sv.scrollerStyle == .legacy {
      let room = NSScroller.scrollerWidth(for: .regular, scrollerStyle: .legacy) / sv.magnification
      if sv.verticalScroller?.isHidden == false { r.size.width += room }
      if sv.horizontalScroller?.isHidden == false { r.size.height += room }
    }
    reach.rest(Rect(x: r.minX, y: r.minY, w: r.width, h: r.height))
    let was = bounds
    fitBoard()
    let rect = { (b: NSRect) in JSONValue.array([b.minX, b.minY, b.width, b.height].map { .number(($0 * 10).rounded() / 10) }) }
    core.flight.note(.decision, "board rest", ["shown": rect(r), "board": rect(bounds), "was": rect(was), "zoom": .number(sv.magnification)])
  }

  /// A zoom or a resize proposes that the clip view show `proposed`, in its own points: the board grows to take it in,
  /// so that zooming out never shows its edge. Returns how far the clip view's points moved under it, as its bounds
  /// did, so that a proposal in the old points can follow.
  func takeIn(_ proposed: NSRect, of clip: NSClipView) -> CGVector {
    let r = convert(proposed, from: clip)
    reach.takeIn(Rect(x: r.minX, y: r.minY, w: r.width, h: r.height))
    return fitBoard(measuring: false)
  }

  /// A pinch begins: the board grows at once to all it could show, zoomed out about the cursor, where AppKit zooms a
  /// pinch, to a little past the least zoom, where AppKit's band stretches it. Grown at its top or left mid-pinch, the
  /// board left the view at its edge, and AppKit's next step slipped it up to 15 pt from under the fingers.
  func reachPinch() {
    guard !rebasing, let sv = enclosingScrollView, let w = window else { return }
    let p = convert(w.convertPoint(fromScreen: NSEvent.mouseLocation), from: nil), s = showing
    let k = sv.magnification / (sv.minMagnification * 0.9)
    guard k > 1 else { return }
    let r = NSRect(x: p.x + (s.minX - p.x) * k, y: p.y + (s.minY - p.y) * k, width: s.width * k, height: s.height * k)
    reach.takeIn(Rect(x: r.minX, y: r.minY, w: r.width, h: r.height))
    fitBoard()
  }

  /// A board smaller than the view, which no zoom should leave, or a zoom showing past the board: a pinch's steps
  /// propose the clip view an origin of 0, 0 and put it past the board's top left after. It takes in what shows at once,
  /// where a pan could not reach the rest of it.
  func coverView() {
    guard !rebasing, let sv = enclosingScrollView as? BoardScrollView else { return }
    let clip = sv.contentView
    let smaller = frame.width < clip.bounds.width - 0.5 || frame.height < clip.bounds.height - 0.5
    guard smaller || sv.zooming && !bounds.insetBy(dx: -0.01, dy: -0.01).contains(showing) else { return }
    let r = showing
    reach.takeIn(Rect(x: r.minX, y: r.minY, w: r.width, h: r.height))
    fitBoard(measuring: false)
  }

  /// Fits the canvas to the board. Grown or shrunk at its left or top, the clip view's points move under what shows,
  /// and its scroll position moves by as much in the same pass, so that nothing on screen moves; returns how far.
  /// A zoom moves no card, so its steps do not measure them again.
  @discardableResult
  func fitBoard(measuring: Bool = true) -> CGVector {
    var b = reachedBoard(measuring: measuring)
    let old = bounds
    guard b != old else { return .zero }
    // while zooming, grown or shrunk at its left or top by whole pixels too, which AppKit then leaves where they are
    if old != .zero, let sv = enclosingScrollView as? BoardScrollView, sv.zooming, let w = window {
      let q = Double(w.backingScaleFactor * sv.magnification)
      let ex = BoardBounds.onPixels(old.minX - b.minX, pixelsPerPoint: q), ey = BoardBounds.onPixels(old.minY - b.minY, pixelsPerPoint: q)
      if ex > 0 || ey > 0 {
        reach.takeIn(Rect(x: b.minX - ex, y: b.minY - ey, w: 1, h: 1))
        b = reachedBoard(measuring: false)
      }
    }
    rebasing = true
    defer { rebasing = false }
    let d = old == .zero ? .zero : CGVector(dx: old.minX - b.minX, dy: old.minY - b.minY)
    let clip = enclosingScrollView?.contentView
    let at = clip?.bounds.origin
    setFrameSize(b.size)
    setBoundsOrigin(b.origin)
    // the card layers and others' marks sit on these two in world points; AppKit leaves their layers' bounds at the
    // origin, so they are set too
    CATransaction.begin()
    CATransaction.setDisableActions(true)
    for v in [host, presenceView] as [NSView] {
      v.frame = b
      v.bounds = b
      v.layer?.bounds = b
    }
    CATransaction.commit()
    if let clip, let at {
      clip.setBoundsOrigin(NSPoint(x: at.x + d.dx, y: at.y + d.dy))
      enclosingScrollView?.reflectScrolledClipView(clip)
    }
    return d
  }

  /// Moves a point to the nearest whole pixel on screen; one conversion for many points.
  func pixelGrid() -> (NSPoint) -> NSPoint {
    let o = convertToBacking(NSPoint.zero), u = convertToBacking(NSPoint(x: 1, y: 1))
    let kx = u.x - o.x, ky = u.y - o.y
    return { p in NSPoint(x: ((o.x + p.x * kx).rounded() - o.x) / kx, y: ((o.y + p.y * ky).rounded() - o.y) / ky) }
  }

  /// `r` moved to the nearest whole pixel on screen.
  func pixelAligned(_ r: NSRect) -> NSRect { NSRect(origin: pixelGrid()(r.origin), size: r.size) }

  var visibleWorldCentre: NSPoint { NSPoint(x: visibleRect.midX, y: visibleRect.midY) }

  /// The front's height: stacking uses it for turned cards too.
  func height(_ id: String) -> Double { heights[id] ?? 2 * Metrics.grid }

  /// Stacks `b` as this canvas would, measuring only cards whose text or width changed.
  func restack(_ b: inout Board) {
    let was = Dictionary(board.cards.map { ($0.id, $0) }, uniquingKeysWith: { a, _ in a })
    var h: [String: Double] = [:]
    for c in b.cards {
      let old = was[c.id]
      h[c.id] = old?.text == c.text && old?.w == c.w ? height(c.id) : Double(TextMetrics.frontHeight(c.text, width: CGFloat(c.w)))
    }
    b.gravity({ h[$0] ?? 2 * Metrics.grid }, beside: model.beside)
  }

  func frontRect(_ c: Card) -> Rect { c.rect(height: overlayHeights[c.id] ?? height(c.id)) }

  /// Where card `c` is drawn: a turned card widens and grows to its back.
  func drawnRect(_ c: Card) -> Rect {
    c.id == turned ? Rect(x: c.x, y: c.y, w: Metrics.backWidth, h: Double(TextMetrics.backHeight(c))) : frontRect(c)
  }

  func card(at p: NSPoint) -> Card? { core.card(at: Point(p)) }

  func lane(at p: NSPoint) -> Lane? { core.lane(at: Point(p)) }

  // MARK: rendering

  private func boardChanged(from before: Board) {
    // the cards change with no view moving: the frames keep what that draws
    (enclosingScrollView as? BoardScrollView)?.frames?.wake()
    if before.cards.count != board.cards.count || !zip(before.cards, board.cards).allSatisfy({ $0.id == $1.id }) {
      let now = Set(board.cards.map(\.id)), then = Set(before.cards.map(\.id))
      appearing = now.subtracting(then)
      // a deleted card shrinks and fades while the others close up
      if !Spring.reduced {
        for id in then.subtracting(now) {
          guard let l = cardLayers[id] else { continue }
          let g = ghost(l)
          g.vanish { g.removeFromSuperlayer() }
        }
      }
    }
    if let t = turned, board.card(t) == nil { turned = nil }
    let live = Set(board.cards.map(\.id) + board.lanes.map(\.id))
    if !selection.isSubset(of: live) { selection = selection.intersection(live) }
    sync(from: before)
    onBoardChange?()
  }

  /// Brings lanes, card heights and card layers in line with the board; heights are measured
  /// again only for cards whose text or width differ from `before`.
  func sync(from before: Board? = nil) {
    placeLanes(appearing: before != nil)
    func measure(_ c: Card) -> Double { Double(TextMetrics.frontHeight(c.text, width: CGFloat(c.w))) }
    if let prev = before?.cards, prev.count == board.cards.count, zip(prev, board.cards).allSatisfy({ $0.id == $1.id }) {
      for (p, c) in zip(prev, board.cards) where p.text != c.text || p.w != c.w { heights[c.id] = measure(c) }
    } else {
      heights = Dictionary(uniqueKeysWithValues: board.cards.map { ($0.id, measure($0)) })
    }
    layoutCards()
    fitBoard()
  }

  /// Places the lanes: those the pointer does not hold spring to their new places; when
  /// `appearing`, new lanes grow in and deleted ones shrink away.
  func placeLanes(appearing: Bool = false) {
    let animate = !Spring.reduced
    var live = Set<String>()
    for l in shown.lanes {
      live.insert(l.id)
      let isNew = laneViews[l.id] == nil
      let v = laneViews[l.id] ?? makeLaneView(l)
      v.lane = l
      v.ringColour = (presence.taken[l.id] ?? presence.seen[l.id])?.nsColour
      let old = v.layer?.position
      v.frame = laneFrame(l)
      guard animate, let layer = v.layer else { continue }
      if isNew {
        if appearing { layer.appear() }
      } else if held.ids.contains(l.id) || presence.taken[l.id] != nil {
        layer.stopMoving()
      } else {
        // in the layer's coordinates, which AppKit may flip
        if let old { layer.springMove(from: CGSize(width: old.x - layer.position.x, height: old.y - layer.position.y)) }
      }
    }
    for (id, v) in laneViews where !live.contains(id) {
      laneViews[id] = nil
      if animate, appearing, let layer = v.layer {
        layer.vanish { v.removeFromSuperview() }
      } else {
        v.removeFromSuperview()
      }
    }
  }

  func laneFrame(_ l: Lane) -> NSRect {
    guard held.ids.contains(l.id) else { return doc(l.rect) }
    let r = doc(l.rect)
    return NSRect(x: r.minX + held.offset.dx, y: r.minY + held.offset.dy,
                  width: r.width + held.growth.dx, height: r.height + held.growth.dy)
  }

  private func makeLaneView(_ l: Lane) -> LaneView {
    let v = LaneView(lane: l)
    addSubview(v, positioned: .below, relativeTo: host)
    laneViews[l.id] = v
    return v
  }

  override func layout() {
    super.layout()
    layoutCards()
  }

  /// Gives a layer to each card near the viewport and takes it back from the rest, so the cost of
  /// scrolling and the memory follow what is on screen, not the size of the board. Moves spring,
  /// except for cards just shown or held by the pointer; new cards grow in. While the zoom
  /// changes, bitmaps are drawn in steps of a quarter, so a pinch does not redraw on every frame,
  /// and cards off screen keep theirs, so a zoom step draws only what it shows. Once the zoom has
  /// settled for a moment, `settle` draws them all at the exact scale, one bitmap pixel per screen
  /// pixel, as the editor draws its text.
  func layoutCards(settle: Bool = false) {
    // before it is in its scroll view the canvas counts as all visible; out of sight it keeps none
    guard enclosingScrollView != nil, let window, window.occlusionState.contains(.visible) else { return }
    let backing = window.backingScaleFactor
    func step(_ scale: CGFloat) -> CGFloat { backing * max(0.25, (scale / backing * 4).rounded(.up) / 4) }
    let exact = backing * zoom
    let zooming = !settle && laidOutZoom.map { $0 != zoom } ?? false
    laidOutZoom = zoom
    let scale = zooming ? step(exact) : exact
    if let e = editing, let c = shown.card(e.id) { e.view.place(editorFrame(c, back: e.back)) }
    let grid = pixelGrid()
    let v = visibleRect
    let near = v.insetBy(dx: -v.width / 4, dy: -v.height / 4)
    let dark = effectiveAppearance.isDark
    let animate = !Spring.reduced
    CATransaction.begin()
    var live = Set<String>()
    var lagging = false
    for (i, c) in shown.cards.enumerated() {
      let turning = turns[c.id]
      var r = doc(turning.map { $0.fade ? drawnRect(c) : turningRect(c, $0.p) } ?? drawnRect(c))
      let isHeld = held.ids.contains(c.id)
      if isHeld { r = r.offsetBy(dx: held.offset.dx, dy: held.offset.dy) }
      guard r.intersects(near) else { continue }
      live.insert(c.id)
      let isNew = cardLayers[c.id] == nil
      let l = cardLayers[c.id] ?? takeLayer(c.id)
      // what someone else holds lies over the resting cards, as on their screen (#647), under what is lifted here
      let theirs = presence.taken[c.id] != nil
      l.zPosition = CGFloat(i) + (raised.contains(c.id) ? 1e6 : theirs ? 5e5 : 0) + (c.id == turned || turning != nil ? 2e6 : 0)
      // cards off screen wait for the zoom to settle; on screen, a bitmap a step covers will do
      let keep = !isNew && !settle && (!r.intersects(v) || zooming && step(l.contentsScale) == scale)
      let s = keep ? l.contentsScale : scale
      if s != exact { lagging = true }
      let f = NSRect(origin: grid(r.origin), size: NSSize(width: (r.width * s).rounded(.up) / s, height: (r.height * s).rounded(.up) / s))
      // a new pixel grid moves the layer a fraction of a pixel, the card not at all; a size snaps
      let old = l.rect
      l.rect = r
      // not the frame, which a lift's scale would distort
      l.bounds = CGRect(origin: .zero, size: f.size)
      l.position = CGPoint(x: f.midX, y: f.midY)
      if isHeld || theirs {
        l.stopMoving()
      } else if animate, !isNew, let old {
        l.springMove(from: CGSize(width: old.minX - r.minX, height: old.minY - r.minY))
      }
      l.setLifted(raised.contains(c.id), animated: animate && !isNew)
      l.setTaken(theirs, animated: animate && !isNew)
      if isNew && animate && appearing.contains(c.id) { l.appear() }
      let backSize = { CGSize(width: Metrics.backWidth, height: Double(TextMetrics.backHeight(c))) }
      let look = CardLayer.Look(card: c, back: c.id == turned, editing: c.id == editingID, dark: dark,
                                turning: turning.map { CardLayer.Turning(p: $0.p, back: backSize()) })
      let ring: CardLayer.Ring? = selection.contains(c.id) ? CardLayer.Ring(colour: Theme.cg(Theme.accent, in: effectiveAppearance), width: 2)
        : presence.taken[c.id].map { CardLayer.Ring(colour: $0.nsColour.cgColor, width: 2) }
        ?? presence.seen[c.id].map { CardLayer.Ring(colour: $0.nsColour.cgColor, width: 1) }
      l.configure(look, size: r.size, ring: ring, scale: s, appearance: effectiveAppearance)
    }
    appearing = []
    for (id, l) in cardLayers where !live.contains(id) {
      l.recycle()
      cardLayers[id] = nil
      if pool.count < 64 { pool.append(l) }
    }
    // cards in the margin can wait a frame or two for their bitmaps, and so can visible cards that
    // only change scale, showing the old bitmap stretched; others are drawn now
    let pending = cardLayers.values.filter { $0.needsDisplay() || ($0.deferred && !$0.refining && $0.frame.intersects(v)) }
    let now = pending.filter { $0.frame.intersects(v) && !$0.refining }
    prerender(now)
    renderLater(pending.filter { !$0.frame.intersects(v) || $0.refining })
    CATransaction.commit()
    settling?.cancel()
    if lagging {
      let work = DispatchWorkItem { [weak self] in self?.layoutCards(settle: true) }
      settling = work
      DispatchQueue.main.asyncAfter(deadline: .now() + 0.3, execute: work)
    }
    showPresence()
  }

  /// Others change what is drawn, in `change`: the card one writes in stays where it is on the screen, as on the web
  /// (`App.stay`, #681). The view goes with it, and all spring from where they showed; short of it at the board's edge,
  /// the card is brought into sight.
  func staying(_ change: () -> Void) { staying(from: editingPlace(), change) }

  /// Where the card one writes in is drawn: from the board, as a window out of sight has no layers.
  private func editingPlace() -> NSRect? { editing.flatMap { shown.card($0.id) }.map { doc(drawnRect($0)) } }

  private func staying(from was: NSRect?, _ change: () -> Void) {
    let id = editing?.id, seen = showing
    change()
    guard let id, editing?.id == id, let was, let now = editingPlace(), let sv = enclosingScrollView as? BoardScrollView else { return }
    let rect = { (r: NSRect) in Rect(x: r.minX, y: r.minY, w: r.width, h: r.height) }
    let by = rect(was).followShift(to: rect(now), in: rect(seen), moving: sv.live || drag != nil)
    guard by != Vector() else { return }
    sv.shift(by: CGVector(dx: by.dx, dy: by.dy))
    let went = CGSize(width: showing.minX - seen.minX, height: showing.minY - seen.minY)
    for l in cardLayers.values.map({ $0 as CALayer }) + laneViews.values.compactMap(\.layer) where !Spring.reduced {
      // in the layer's coordinates, which AppKit may flip
      let o = host.layer!.convert(CGPoint.zero, to: l.superlayer), p = host.layer!.convert(CGPoint(x: went.width, y: went.height), to: l.superlayer)
      l.springMove(from: CGSize(width: p.x - o.x, height: p.y - o.y))
    }
    core.flight.note(.decision, "follow", ["by": .array([.number(by.dx), .number(by.dy)]), "went": .array([.number(went.width), .number(went.height)])])
    if abs(went.width - by.dx) > 0.5 || abs(went.height - by.dy) > 0.5 { revealEditing() }
  }

  private func presenceChanged(from old: CanvasPresence) {
    staying(from: stood) { presenceMoved(from: old) }
  }

  private func presenceMoved(from old: CanvasPresence) {
    let taken = Set(presence.taken.keys)
    core.letGo(Set(old.taken.keys).subtracting(taken), at: ProcessInfo.processInfo.systemUptime)
    if !selection.isDisjoint(with: taken) { selection.subtract(taken) }
    let sizing = { (o: [String: LiveFields]) in o.mapValues { [$0["text"], $0["w"]] } }
    if sizing(presence.overlay) != sizing(old.overlay) || presence.taken != old.taken || presence.seen != old.seen {
      overlayHeights = [:]
      for c in shown.cards where presence.overlay[c.id]?["text"] != nil || presence.overlay[c.id]?["w"] != nil || board.card(c.id) == nil {
        overlayHeights[c.id] = Double(TextMetrics.frontHeight(c.text, width: CGFloat(c.w)))
      }
    }
    if presence.overlay != old.overlay || presence.taken != old.taken || presence.seen != old.seen {
      placeLanes()
      layoutCards()
    } else {
      showPresence()
    }
  }

  /// Puts others' cursors and the names over what they hold where the board shows them.
  func showPresence() {
    // the name covered what they write; the card they hold has it above
    let writing = Set(presence.carets.map(\.key))
    var marks = presence.cursors.map {
      PresenceView.Mark(key: "cursor " + $0.key, kind: .cursor, person: $0.person, rect: NSRect(x: $0.x, y: $0.y, width: 0, height: 0),
                        named: !writing.contains($0.key))
    }
    let s = shown
    for (id, holder) in presence.taken {
      var person = holder
      if id == core.refused { person.name += " has it" }
      guard let r = s.card(id).map(drawnRect) ?? s.lane(id)?.rect else { continue }
      let d = doc(r)
      marks.append(PresenceView.Mark(key: "label " + id, kind: .label, person: person, rect: NSRect(x: d.minX - 4, y: d.minY - 6, width: 0, height: 0)))
    }
    for t in presence.carets {
      guard let c = s.card(t.caret.id), t.caret.back == (turned == c.id) else { continue }
      let r = doc(drawnRect(c))
      let back = t.caret.back
      let styled = back ? Typo.back(text: c.text, notes: c.notes ?? "", placeholder: false) : Typo.front(c.text)
      let inset = back ? NSSize(width: Typo.backPad, height: Typo.backPad) : NSSize(width: Typo.padX, height: Typo.padY)
      // on the back the notes follow the heading line
      let at = back ? (String(c.text.prefix { $0 != "\n" }) as NSString).length + 1 + t.caret.at : t.caret.at
      let k = TextMetrics.caret(styled, width: r.width - 2 * inset.width, at: at)
      marks.append(PresenceView.Mark(key: "caret " + t.key, kind: .caret, person: t.person, rect: k.offsetBy(dx: r.minX + inset.width, dy: r.minY + inset.height)))
    }
    presenceView.show(marks, zoom: zoom)
  }

  /// Draws the bitmaps of several cards at once on all cores, as when a zoom step crosses to a new
  /// scale; the layers show them when Core Animation asks them to display.
  private func prerender(_ layers: [CardLayer]) {
    for l in layers where l.deferred {
      l.deferred = false
      l.setNeedsDisplay()
    }
    guard layers.count >= 4 else { return }
    let inputs = layers.map(\.input)
    let surfaces = Self.render(inputs)
    for (k, l) in layers.enumerated() {
      guard let i = inputs[k] else { continue }
      l.prepared = (i, surfaces[k])
      CardLayer.drawCount += 1
    }
  }

  /// Draws off the main thread; the layers show their bitmaps on a later frame, if they still fit.
  private func renderLater(_ layers: [CardLayer]) {
    let layers = layers.filter { !$0.deferred }
    guard !layers.isEmpty else { return }
    let inputs = layers.map(\.input)
    for l in layers { l.deferred = true }
    DispatchQueue.global(qos: .userInitiated).async { [weak self] in
      let surfaces = Self.render(inputs)
      DispatchQueue.main.async {
        for (k, l) in layers.enumerated() where l.deferred {
          l.deferred = false
          guard let i = inputs[k], l.input == i else {
            // changed while drawing: the next layout pass draws it again
            l.setNeedsDisplay()
            self?.needsLayout = true
            continue
          }
          l.prepared = (i, surfaces[k])
          l.setNeedsDisplay()
          CardLayer.drawCount += 1
        }
      }
    }
  }

  private static func render(_ inputs: [CardLayer.Input?]) -> [IOSurface?] {
    var surfaces = [IOSurface?](repeating: nil, count: inputs.count)
    surfaces.withUnsafeMutableBufferPointer { out in
      // worker threads drain no autorelease pool of their own; text drawing fills one
      DispatchQueue.concurrentPerform(iterations: inputs.count) { k in autoreleasepool { out[k] = inputs[k].flatMap(CardLayer.render) } }
    }
    return surfaces
  }

  /// Gives back every card layer and its bitmap. The window server may hold on to bitmaps it last
  /// showed; marked volatile, they stop counting against the app and the system can take them.
  func releaseCards() {
    for l in cardLayers.values {
      (l.contents as! IOSurface?)?.setPurgeable(.purgeableVolatile, oldState: nil)
      l.recycle()
    }
    cardLayers = [:]
    pool = []
  }

  private func takeLayer(_ id: String) -> CardLayer {
    let l = pool.popLast() ?? CardLayer()
    host.layer!.addSublayer(l)
    cardLayers[id] = l
    return l
  }

  override func viewDidChangeEffectiveAppearance() {
    super.viewDidChangeEffectiveAppearance()
    tintMarquee()
    layoutCards()
  }

  /// The selection box's colours for the current appearance.
  func tintMarquee() {
    marquee.layer?.borderColor = Theme.cg(Theme.accent, in: effectiveAppearance)
    marquee.layer?.backgroundColor = Theme.cg(Theme.accent.withAlphaComponent(0.08), in: effectiveAppearance)
  }
}
