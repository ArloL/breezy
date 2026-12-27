import AppKit
import BreezyKit

extension Point {
  init(_ p: NSPoint) { self.init(x: Double(p.x), y: Double(p.y)) }
}

extension CanvasView {
  override func mouseMoved(with event: NSEvent) {
    core.hover(at: Point(world(event)))
    showHand(core.link(at: Point(world(event))) != nil)
    onPointer?(world(event))
  }

  override func mouseExited(with event: NSEvent) {
    core.hover(at: nil)
    showHand(false)
    onPointer?(nil)
  }

  /// Set at each move, as AppKit puts the arrow back by itself; off a link, only once, as an editor there has its own.
  private func showHand(_ on: Bool) {
    if on { NSCursor.pointingHand.set() } else if hand { NSCursor.arrow.set() }
    hand = on
  }

  /// What the link drawn at `p` of card `c` opens; nil where there is none.
  func link(on c: Card, at p: NSPoint) -> String? {
    let back = turned == c.id, links = Link.all(in: back ? c.notes ?? "" : c.text)
    guard !links.isEmpty, let (s, width, origin) = textLayout(SearchIndex.Entry(id: c.id, side: back ? .back : .front, range: NSRange())) else { return nil }
    let (storage, manager, container) = TextMetrics.layout(s, width: width), q = NSPoint(x: p.x - origin.x, y: p.y - origin.y)
    defer { withExtendedLifetime(storage) {} }
    let glyph = manager.glyphIndex(for: q, in: container)
    // the nearest one, where there is none
    guard manager.lineFragmentUsedRect(forGlyphAt: glyph, effectiveRange: nil).contains(q) else { return nil }
    let at = manager.characterIndexForGlyph(at: glyph)
    return links.first { $0.range.contains(at) }?.url
  }

  /// Before the window hands a press on, as it ends an edit first.
  func aim(_ event: NSEvent) { aimed = core.hit(at: Point(world(event))) }

  override func mouseDown(with event: NSEvent) {
    endEditing()
    window?.makeFirstResponder(self)
    // a press catches the view where it glides, as a scroll or pinch does
    wayBack.press { (enclosingScrollView as? BoardScrollView)?.stopPan() }
    let m = event.modifierFlags
    // ⌃-click asks for a menu
    if m.contains(.control) { aimed?.link = nil }
    core.press(at: Point(world(event)), on: aimed, clickCount: event.clickCount, shift: m.contains(.shift) || m.contains(.command), option: m.contains(.option))
    if core.refused != nil { showPresence() }
  }

  override func mouseDragged(with event: NSEvent) {
    onPointer?(world(event))
    guard drag != nil else { return }
    dragPoint = onBoard(event.locationInWindow)
    dragged()
    if drag?.moved == true {
      showHand(false)
      // what one drags is to stay under the pointer
      wayBack.stay()
    }
    edgeScroll()
  }

  /// `p`, in the window, or what is beside it on the board's left edge when it is over the sidebar: a card or lane stays
  /// in sight at that edge.
  private func onBoard(_ p: NSPoint) -> NSPoint {
    guard let clip = enclosingScrollView?.contentView else { return p }
    let left = clip.convert(clip.bounds, to: nil).minX
    return NSPoint(x: left > 0 ? max(p.x, left) : p.x, y: p.y)
  }

  /// Carries the drag to where the pointer is; the board may have scrolled under it.
  private func dragged() {
    guard drag != nil, let w = dragPoint else { return }
    core.dragged(to: Point(world(at: w)))
    guard let r = core.marquee else { return }
    marquee.frame = doc(r)
    if marquee.isHidden {
      // coloured as it appears: the appearance callback does not come at launch
      tintMarquee()
      marquee.isHidden = false
    }
  }

  /// Near or past the edge of the visible area a drag scrolls the board, slowly at first and
  /// faster the longer it stays there, as in Freeform.
  private func edgeScroll() {
    // a press that has not become a drag yet stays put
    guard let d = drag, d.moved || d.kind == .marquee, edgeDirection() != nil else { return stopEdgeScroll() }
    guard edgeScrolling == nil else { return }
    let link = displayLink(target: self, selector: #selector(edgeTick(_:)))
    link.add(to: .main, forMode: .common)
    let now = CACurrentMediaTime()
    edgeScrolling = (link, now, now)
  }

  func stopEdgeScroll() {
    edgeScrolling?.link.invalidate()
    edgeScrolling = nil
  }

  /// Which way the board scrolls for a pointer within `EdgeScroll.zone` points of an edge.
  private func edgeDirection() -> CGVector? {
    guard let clip = enclosingScrollView?.contentView, let p = dragPoint else { return nil }
    let a = clip.convert(clip.bounds, to: nil)
    let zone = CGFloat(EdgeScroll.zone)
    func dir(_ v: CGFloat, _ lo: CGFloat, _ hi: CGFloat) -> CGFloat { v - lo <= zone ? -1 : hi - v <= zone ? 1 : 0 }
    // the window's y grows upwards, the board's downwards
    let v = CGVector(dx: dir(p.x, a.minX, a.maxX), dy: -dir(p.y, a.minY, a.maxY))
    return v == .zero ? nil : v
  }

  @objc private func edgeTick(_ link: CADisplayLink) {
    guard var e = edgeScrolling, let dir = edgeDirection(), let sv = enclosingScrollView else { return stopEdgeScroll() }
    let ms = min(64, max(0, (link.timestamp - e.last) * 1000))
    e.last = link.timestamp
    edgeScrolling = e
    let d = CGFloat(EdgeScroll.speed(heldMs: (link.timestamp - e.since) * 1000) * ms) / zoom
    let clip = sv.contentView
    var b = clip.bounds
    b.origin.x += dir.dx * d
    b.origin.y += dir.dy * d
    clip.scroll(to: clip.constrainBoundsRect(b).origin)
    sv.reflectScrolledClipView(clip)
    dragged()
  }

  override func mouseUp(with event: NSEvent) {
    guard drag != nil else { return }
    droppedAside = onBoard(event.locationInWindow) != event.locationInWindow
    letGo()
  }

  func letGo() {
    dragPoint = nil
    stopEdgeScroll()
    marquee.isHidden = true
    core.release()
    droppedAside = false
    placeLanes()
    layoutCards()
  }

  /// The view's part of a drag's end that was not a release: Esc, or someone else got there first.
  func dragCancelled() {
    dragPoint = nil
    stopEdgeScroll()
    marquee.isHidden = true
    placeLanes()
    layoutCards()
  }

  /// The folded corner, which turns the card over.
  func hitsFold(_ c: Card, _ p: NSPoint) -> Bool { core.hitsFold(c, Point(p)) }
}

extension CanvasView {
  /// Glides the view after cards, or a lane, let go at `was`, where the drop sent them out of sight, or, let go over the
  /// sidebar, wherever they are partly out of it.
  func followDrop(_ was: [Origin]) {
    follow("drop") { area, z in
      let held = droppedAside ? was.map { Origin(id: $0.id, x: area.x / z, y: area.y / z) } : was
      return core.followDropShift(held, in: area, zoom: z)
    }
  }

  /// Goes to what an undo or redo of the board `was` changed out of sight.
  func followStep(_ was: Board) {
    follow("undo") { core.stepShift(from: was, in: $0, zoom: $1) }
  }

  /// Pans by what `shift` asks of the area on screen, or of the one a pan under way goes to.
  func follow(_ path: String, _ shift: (Rect, Double) -> Vector) {
    guard let scroll = enclosingScrollView as? BoardScrollView else { return }
    // in screen points, as the pad is; the find bar covers the insets
    let v = visibleRect, at = scroll.panTo ?? v.origin, z = Double(zoom), i = scroll.contentView.contentInsets
    let area = Rect(x: at.x * z + i.left, y: at.y * z + i.top, w: v.width * z - i.left - i.right, h: v.height * z - i.top - i.bottom)
    let s = shift(area, z)
    guard s != Vector() else { return }
    core.flight.note(.decision, "reveal", ["path": .string(path), "pan": .array([.number(s.dx.rounded()), .number(s.dy.rounded())])])
    scroll.springScroll(to: NSPoint(x: at.x - s.dx / z, y: at.y - s.dy / z))
    // where a card was that the undo took away may be past the board without it
    fitBoard()
  }
}
