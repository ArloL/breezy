import AppKit
import BreezyKit

/// Keeps a frame in the board's recording on every display frame while the view moves, and one once it rests: what
/// showed, what moved it and what drew it, as scripts/frames/fields.json lists them
/// (docs/superpowers/specs/2026-11-11-breezy-native-reference-2-design.md). Its display link runs only while the view
/// moves or input comes, and stops after half a second still.
@MainActor final class FrameRecorder: NSObject {
  private weak var scrollView: NSScrollView?
  private let flight: Flight
  /// How far, in view pt, what is drawn reaches short of the view: grey where no board is drawn. Main's grid fills the
  /// whole view, so 0 unless the window says otherwise.
  var drawnShort: () -> Double = { 0 }
  /// How many animations run on the board's cards' host layer: none but a plant's, as AppKit left the layer's implicit
  /// actions on, and adding a card cross-faded the whole board (5c41379).
  var fading: () -> Double = { 0 }
  private var link: CADisplayLink?
  /// Whether its display link runs, which costs a quarter of a zoom's CPU on an empty board (the nightly's bench).
  var linked: Bool { link != nil }
  private var lastShown: [Double?]?
  private var lastInput: [Double]?
  private var stillFrames = 0
  private var wheel = (dx: 0.0, dy: 0.0, phase: 0.0, momentum: 0.0)
  private var magnify = 0.0, gesture = 0.0
  /// Whether fingers on the trackpad scroll the view, resting there too.
  var fingersScroll: Bool { [1, 2, 4].contains(wheel.phase) }
  /// When the last scroll event came, by the system's uptime: momentum's too, which skip the scroll view's override.
  private(set) var lastWheel = 0.0
  /// A row for a move no input made is due at the run loop's next turn.
  private var changeDue = false
  /// Where the last event was, in the window, while its gesture goes on.
  private var pointer: NSPoint?

  init(scrollView: NSScrollView, flight: Flight) {
    self.scrollView = scrollView
    self.flight = flight
    super.init()
    let clip = scrollView.contentView
    clip.postsBoundsChangedNotifications = true
    clip.postsFrameChangedNotifications = true
    for name in [NSView.boundsDidChangeNotification, NSView.frameDidChangeNotification] {
      NotificationCenter.default.addObserver(self, selector: #selector(moved), name: name, object: clip)
    }
    // what the app takes from its queue, not a monitor or the scroll view's overrides, which NSScrollView skips
    (NSApp as? BreezyApplication)?.observeDequeued(by: self) { [weak self] e in
      guard let self, e.window != nil, e.window === self.scrollView?.window else { return }
      self.observe(e)
    }
  }

  /// Keeps `e`'s input for the next frame: what the app takes from its queue, and what a replay hands the window, which
  /// skips it.
  func observe(_ e: NSEvent) {
    switch e.type {
    case .magnify: magnified(e)
    case .smartMagnify: smartMagnified(e)
    case .scrollWheel: scrolled(e)
    default: break
    }
  }

  isolated deinit {
    (NSApp as? BreezyApplication)?.stopObserving(by: self)
  }

  /// Where `e` was in the window: a replayed event has none, and its location is on screen.
  private func place(_ e: NSEvent) -> NSPoint {
    scrollView?.window.map { RawReplay.inWindow(e, of: $0) } ?? e.locationInWindow
  }

  private func scrolled(_ e: NSEvent) {
    wheel.dx += e.scrollingDeltaX
    wheel.dy += e.scrollingDeltaY
    wheel.phase = Double(e.phase.rawValue)
    wheel.momentum = Double(e.momentumPhase.rawValue)
    lastWheel = ProcessInfo.processInfo.systemUptime
    pointer = place(e)
    wake()
  }

  private func magnified(_ e: NSEvent) {
    magnify += e.magnification
    // a begin stays until a frame keeps it, though the pinch's next event comes in the same frame
    gesture = e.phase.contains(.began) ? 1 : e.phase.contains(.ended) || e.phase.contains(.cancelled) ? 3 : gesture == 1 ? 1 : 2
    pointer = place(e)
    wake()
  }

  /// A two-finger double tap: a gesture of one event, as the reference app keeps it.
  private func smartMagnified(_ e: NSEvent) {
    gesture = 3
    pointer = place(e)
    wake()
  }

  /// The view moved: with input under way, or the link already running, the link keeps its frames; a move no input
  /// made, as a spring's zoom, a glide or a resize, keeps a row as it comes and one once it rests, with no link.
  @objc private func moved() {
    let input = wheel.dx != 0 || wheel.dy != 0 || magnify != 0 || gesture != 0 || wheel.phase != 0 || wheel.momentum != 0
    if link != nil || input { return wake() }
    if !changeDue {
      changeDue = true
      RunLoop.main.perform(inModes: [.common]) { [weak self] in
        guard let self else { return }
        self.changeDue = false
        if self.link == nil, let shown = self.shown() { self.write(shown) }
      }
    }
    NSObject.cancelPreviousPerformRequests(withTarget: self, selector: #selector(rested), object: nil)
    perform(#selector(rested), with: nil, afterDelay: 0.1, inModes: [.common])
  }

  @objc private func rested() {
    if link == nil, let shown = shown() { write(shown) }
  }

  /// Keeps frames again: as the view moves or input comes, and as the board's cards change, which moves no view.
  func wake() {
    stillFrames = 0
    guard link == nil, let sv = scrollView else { return }
    let l = sv.displayLink(target: self, selector: #selector(tick))
    l.add(to: .main, forMode: .common)
    link = l
  }

  @objc private func tick() {
    guard let shown = shown() else { return stop() }
    let input = [wheel.dx, wheel.dy, wheel.phase, wheel.momentum, magnify, gesture]
    // a phase is held, not input: a scroll that may begin and never does held the recorder writing for good, and the
    // ring let the gesture before it go
    let moving = shown != lastShown || wheel.dx != 0 || wheel.dy != 0 || magnify != 0 || input != lastInput
    lastInput = input
    if moving || stillFrames == 0 {
      write(shown)
      if !moving { stillFrames = 1 }
    } else {
      stillFrames += 1
      if stillFrames > 30 { stop() }
    }
    if moving { stillFrames = 0 }
    lastShown = shown
    wheel = (0, 0, wheel.phase == 8 || wheel.phase == 16 ? 0 : wheel.phase, wheel.momentum == 3 ? 0 : wheel.momentum)
    magnify = 0
    if gesture == 3 { gesture = 0; pointer = nil } else if gesture == 1 { gesture = 2 }
  }

  private func write(_ shown: [Double?]) {
    let input = [wheel.dx, wheel.dy, wheel.phase, wheel.momentum, magnify, gesture]
    flight.frame(Array(shown.prefix(11)) + [nil, nil, nil, nil] + input.map { Optional($0) } + Array(shown.suffix(6)))
  }

  private func stop() {
    link?.invalidate()
    link = nil
  }

  /// The camera, the view, the board and the pointer, then the knobs' sizes and places and what is drawn short: the
  /// fields but `t`, the fingers and the input, in order.
  private func shown() -> [Double?]? {
    guard let sv = scrollView, let doc = sv.documentView, let window = sv.window else { return nil }
    let clip = sv.contentView, z = sv.magnification
    let cam = doc.convert(clip.bounds.origin, from: clip)
    let at = pointer ?? window.mouseLocationOutsideOfEventStream
    let q = clip.convert(at, from: nil)
    let px = (q.x - clip.bounds.minX) * z, py = (clip.isFlipped ? q.y - clip.bounds.minY : clip.bounds.maxY - q.y) * z
    let b = doc.bounds
    let geometry: [Double?] = [z, cam.x, cam.y, clip.frame.width, clip.frame.height, b.minX, b.minY, b.width, b.height, px, py]
    let h = sv.horizontalScroller, v = sv.verticalScroller
    return geometry + [h.map { Double($0.knobProportion) }, v.map { Double($0.knobProportion) }, h.map { $0.doubleValue }, v.map { $0.doubleValue }, drawnShort(), fading()]
  }
}
