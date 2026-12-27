import AppKit
import BreezyKit

extension NSTextView {
  /// The undo manager of a field in a board's window goes on to the board's: ⌘Z with no typing left, and ⇧⌘Z even with
  /// some to bring back, changed the board unseen (#709). That link is cut before `selector` gets to the window.
  func keepUndo(from selector: Selector!) {
    let cut = NSSelectorFromString("setNextUndoManager:")
    guard selector == Selector(("undo:")) || selector == Selector(("redo:")), let typing = undoManager, typing.responds(to: cut) else { return }
    typing.perform(cut, with: nil)
  }
}

/// ⌘-scroll zooms around the pointer; pinch is the scroll view's own. Zoom commands spring, and a
/// scroll or pinch catches the spring where it is. Springs hold their points in the document's own coordinates, the
/// board's, which stay put as the board grows at its left or top, where the clip view's move.
final class BoardScrollView: NSScrollView {
  /// `at`: where on screen the zoom holds `centre`, from the clip view's origin; `left`: where its last frame left that
  /// origin, in the document's points.
  private var spring: (value: Double, v: Double, to: Double, centre: NSPoint, at: CGVector, left: NSPoint, last: CFTimeInterval)?
  private var link: CADisplayLink?
  /// A pan the app makes, each axis on the camera's spring, as the web app's camera pans.
  private var pan: (x: Double, vx: Double, y: Double, vy: Double, to: NSPoint, last: CFTimeInterval, link: CADisplayLink)?
  /// After Find opens or closes.
  var onFind: (() -> Void)?
  /// What keeps the view's frames in the board's recording.
  var frames: FrameRecorder?

  /// Whether a gesture scrolls the view, and whether one zooms it, as AppKit brackets them; the two can overlap.
  private(set) var scrolling = false
  private var settling: DispatchWorkItem?
  private(set) var magnifying = false
  var live: Bool { scrolling || magnifying }

  override init(frame: NSRect) {
    super.init(frame: frame)
    contentView = BoardClipView()
    let nc = NotificationCenter.default
    let flags: [(Notification.Name, ReferenceWritableKeyPath<BoardScrollView, Bool>, Bool)] = [
      (Self.willStartLiveScrollNotification, \.scrolling, true), (Self.didEndLiveScrollNotification, \.scrolling, false),
      (Self.willStartLiveMagnifyNotification, \.magnifying, true), (Self.didEndLiveMagnifyNotification, \.magnifying, false),
    ]
    for name in [Notification.Name.NSUndoManagerDidUndoChange, .NSUndoManagerDidRedoChange] {
      nc.addObserver(forName: name, object: nil, queue: nil) { [weak self] n in
        MainActor.assumeIsolated {
          // the Find field takes text back without saying so, which left the hits on what it held before
          if let editor = self?.findEditor, editor.undoManager === n.object as? UndoManager { editor.didChangeText() }
        }
      }
    }
    for (name, flag, now) in flags {
      nc.addObserver(forName: name, object: self, queue: .main) { [weak self] _ in
        MainActor.assumeIsolated {
          self?[keyPath: flag] = now
        }
      }
    }
  }

  required init?(coder: NSCoder) { fatalError() }

  /// Closing Find gives the board the keyboard, which AppKit has just handed to a scroller, wherever it was, and turns
  /// back the card Find turned.
  override var isFindBarVisible: Bool {
    didSet {
      if isFindBarVisible != oldValue { onFind?() }
      guard oldValue, !isFindBarVisible else { return }
      window?.makeFirstResponder(documentView)
      (documentView as? CanvasView)?.endFind()
    }
  }

  private var findEditor: NSTextView? {
    guard let editor = window?.firstResponder as? NSTextView, editor.isFieldEditor, let bar = findBarView,
          (editor.delegate as? NSView)?.isDescendant(of: bar) == true else { return nil }
    return editor
  }

  /// AppKit asks here on its way from the Find field to the window's `undo:`.
  override func responds(to selector: Selector!) -> Bool {
    findEditor?.keepUndo(from: selector)
    return super.responds(to: selector)
  }

  /// Whether the view moves of itself, on a spring.
  var animating: Bool { spring != nil || pan != nil }

  /// From the clip view's points to the document's.
  private var offset: CGVector {
    guard let d = documentView else { return .zero }
    return CGVector(dx: d.bounds.minX - d.frame.minX, dy: d.bounds.minY - d.frame.minY)
  }

  private func clip(_ p: NSPoint) -> NSPoint { NSPoint(x: p.x - offset.dx, y: p.y - offset.dy) }

  override func scrollWheel(with event: NSEvent) {
    stopSpring()
    stopPan()
    guard event.modifierFlags.contains(.command) else {
      super.scrollWheel(with: event)
      return settleLater()
    }
    let p = contentView.convert(event.locationInWindow, from: nil)
    let step = event.hasPreciseScrollingDeltas ? 0.01 : 0.1
    setMagnification(magnification * exp(event.scrollingDeltaY * step), centeredAt: p)
  }

  /// Zoomed out, AppKit's bounce stops a few pt short of the board's edge and its scroll never ends, so that it starts
  /// no pinch (2612.0.270): once the view has stood still past the edge for 0.1 s with no scroll event, no fingers
  /// holding it stretched there and no pinch, it is put on the edge, and AppKit ends the scroll. Looked at again every
  /// 0.1 s while the scroll is live: momentum's events skip `scrollWheel(with:)`, and not every momentum says it ended.
  private func settleLater() {
    settling?.cancel()
    let at = contentView.bounds.origin
    let settle = DispatchWorkItem { [weak self] in
      guard let self, scrolling else { return }
      let clip = contentView, to = clip.constrainBoundsRect(clip.bounds).origin
      let quiet = ProcessInfo.processInfo.systemUptime - (frames?.lastWheel ?? 0) >= 0.1
      guard clip.bounds.origin == at, quiet, frames?.fingersScroll != true, !magnifying else { return settleLater() }
      guard to != at else { return }
      clip.scroll(to: to)
      reflectScrolledClipView(clip)
    }
    settling = settle
    DispatchQueue.main.asyncAfter(deadline: .now() + 0.1, execute: settle)
  }

  override func magnify(with event: NSEvent) {
    stopSpring()
    stopPan()
    endCoast(for: event)
    super.magnify(with: event)
  }

  /// AppKit starts no magnify while its scroll is live, and it coasts on by its own law after the fingers of a pinch
  /// have ended momentum: the pinch did nothing and the board ran on under it (2612.0.270). So a pinch that finds a
  /// scroll live with no fingers scrolling ends it as two fingers at rest do, by the pair of scroll events the system
  /// sends for them: AppKit ends the scroll at once and takes the pinch from this event on. A view its bounce left
  /// past the board's edge is put on the edge first, or the pair ends nothing: `settleLater` may not have come yet.
  private func endCoast(for pinch: NSEvent) {
    guard scrolling, !magnifying, frames?.fingersScroll != true, pinch.phase.isDisjoint(with: [.ended, .cancelled]) else { return }
    let clip = contentView, edge = clip.constrainBoundsRect(clip.bounds).origin
    if edge != clip.bounds.origin {
      clip.scroll(to: edge)
      reflectScrolledClipView(clip)
    }
    for phase in [CGScrollPhase.mayBegin, .cancelled] {
      guard let rest = CGEvent(scrollWheelEvent2Source: nil, units: .pixel, wheelCount: 2, wheel1: 0, wheel2: 0, wheel3: 0) else { return }
      rest.setIntegerValueField(.scrollWheelEventIsContinuous, value: 1)
      rest.setIntegerValueField(.scrollWheelEventScrollPhase, value: Int64(phase.rawValue))
      if let at = pinch.cgEvent?.location { rest.location = at }
      if let e = NSEvent(cgEvent: rest) { super.scrollWheel(with: e) }
    }
  }

  /// A two-finger double tap zooms as AppKit's own, from 100 % to 150 % and from any other zoom to 100 %, but about the
  /// finger: AppKit's goes about the document's point taken for the clip view's, off by the board's origin (#388).
  override func smartMagnify(with event: NSEvent) {
    stopSpring()
    stopPan()
    guard let window else { return }
    let zoom = abs(magnification - 1) < 0.001 ? 1.5 : 1, at = contentView.convert(RawReplay.inWindow(event, of: window), from: nil)
    NSAnimationContext.runAnimationGroup { _ in animator().setMagnification(zoom, centeredAt: at) }
  }

  /// Springs the zoom to `zoom` keeping clip view point `centre` in place, in log space so zooming
  /// in and out feel alike.
  func springMagnification(to zoom: CGFloat, centeredAt centre: NSPoint) {
    stopPan()
    let z = min(max(zoom, minMagnification), maxMagnification)
    guard !Spring.reduced else {
      stopSpring()
      return setMagnification(z, centeredAt: centre)
    }
    let o = offset
    spring = (log(magnification), spring?.v ?? 0, log(z), NSPoint(x: centre.x + o.dx, y: centre.y + o.dy), onScreen(centre), docOrigin, CACurrentMediaTime())
    guard link == nil else { return }
    let l = displayLink(target: self, selector: #selector(tick(_:)))
    l.add(to: .main, forMode: .common)
    link = l
  }

  /// The clip view's origin, in the document's points.
  private var docOrigin: NSPoint {
    let o = contentView.bounds.origin
    return NSPoint(x: o.x + offset.dx, y: o.y + offset.dy)
  }

  /// Where on screen the clip view's point `p` is, from its origin.
  private func onScreen(_ p: NSPoint) -> CGVector {
    let o = contentView.bounds.origin
    return CGVector(dx: (p.x - o.x) * magnification, dy: (p.y - o.y) * magnification)
  }

  private func stopSpring() {
    link?.invalidate()
    link = nil
    spring = nil
  }

  /// The zoom a spring under way goes to.
  var zoomTo: Double? { spring.map { exp($0.to) } }

  /// Where a pan under way goes.
  var panTo: NSPoint? { pan?.to }

  /// Springs the visible area's origin, in the document's points, to `origin`; a pan under way turns towards it.
  func springScroll(to origin: NSPoint) {
    guard !Spring.reduced else {
      stopPan()
      contentView.scroll(to: clip(origin))
      return reflectScrolledClipView(contentView)
    }
    let at = contentView.bounds.origin, o = offset
    let link = pan?.link ?? displayLink(target: self, selector: #selector(panTick(_:)))
    if pan == nil { link.add(to: .main, forMode: .common) }
    pan = (Double(at.x + o.dx), pan?.vx ?? 0, Double(at.y + o.dy), pan?.vy ?? 0, origin, CACurrentMediaTime(), link)
  }

  /// Moves what shows by `d`, in the document's points, at once; a pan under way goes on to where it went, by as much
  /// more, and a zoom about what moved with it.
  func shift(by d: CGVector) {
    if let c = spring?.centre { spring?.centre = NSPoint(x: c.x + d.dx, y: c.y + d.dy) }
    if var p = pan {
      (p.x, p.y, p.to) = (p.x + d.dx, p.y + d.dy, NSPoint(x: p.to.x + d.dx, y: p.to.y + d.dy))
      pan = p
    }
    let at = contentView.bounds.origin
    contentView.scroll(to: NSPoint(x: at.x + d.dx, y: at.y + d.dy))
    reflectScrolledClipView(contentView)
  }

  /// Has a spring's zoom at its end at once.
  func finishZoom() {
    guard let s = spring else { return }
    stopSpring()
    let zoom = exp(s.to), by = zoom / magnification, c = clip(s.centre)
    guard by != 1 else { return }
    let now = onScreen(c), k = (1 - by) * magnification
    setMagnification(zoom, centeredAt: NSPoint(x: c.x + (s.at.dx - now.dx) / k, y: c.y + (s.at.dy - now.dy) / k))
  }

  /// Ends a spring's zoom or pan where it is.
  func stopSprings() {
    stopSpring()
    stopPan()
  }

  func stopPan() {
    pan?.link.invalidate()
    pan = nil
  }

  @objc private func panTick(_ link: CADisplayLink) {
    guard var p = pan else { return stopPan() }
    let dt = min(0.064, max(0, link.timestamp - p.last))
    p.last = link.timestamp
    Spring.camera.step(&p.x, &p.vx, to: p.to.x, dt: dt)
    Spring.camera.step(&p.y, &p.vy, to: p.to.y, dt: dt)
    let done = abs(p.x - p.to.x) < 0.1 && abs(p.y - p.to.y) < 0.1 && abs(p.vx) < 1 && abs(p.vy) < 1
    if done { stopPan() } else { pan = p }
    contentView.scroll(to: clip(done ? p.to : NSPoint(x: p.x, y: p.y)))
    reflectScrolledClipView(contentView)
  }

  @objc private func tick(_ link: CADisplayLink) {
    guard var s = spring else { return stopSpring() }
    Spring.camera.step(&s.value, &s.v, to: s.to, dt: min(0.064, max(0, link.timestamp - s.last)))
    s.last = link.timestamp
    // what something else scrolled since the last frame stays: the zoom goes on from there
    let o = docOrigin
    if abs(o.x - s.left.x) > 0.01 || abs(o.y - s.left.y) > 0.01 { s.at = onScreen(clip(s.centre)) }
    let done = abs(s.value - s.to) < 1e-5 && abs(s.v) < 1e-4
    if done { stopSpring() } else { spring = s }
    let zoom = exp(done ? s.to : s.value), by = zoom / magnification, c = clip(s.centre)
    guard by != 1 else { return }
    // AppKit puts each frame's scroll position on whole pixels, which slipped the centre up to 5 pt in one zoom: zoomed
    // about the point from which it lands where it belongs
    let now = onScreen(c), slip = CGVector(dx: s.at.dx - now.dx, dy: s.at.dy - now.dy), k = (1 - by) * magnification
    setMagnification(zoom, centeredAt: NSPoint(x: c.x + slip.dx / k, y: c.y + slip.dy / k))
    spring?.left = docOrigin
  }
}

/// A window resized, or a find bar shown or hidden: the board, whose margin is the view's, is fitted first, and reaches
/// what the view will show, so that one made larger at the board's edge shifts nothing back inside.
final class BoardClipView: NSClipView {
  override func setFrameSize(_ newSize: NSSize) {
    if let canvas = documentView as? CanvasView, let z = enclosingScrollView?.magnification, frame.size != .zero {
      canvas.fitBoard(showing: NSRect(origin: canvas.showing.origin, size: NSSize(width: newSize.width / z, height: newSize.height / z)))
    }
    super.setFrameSize(newSize)
  }
}
