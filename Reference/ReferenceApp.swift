import AppKit

// AppKit's own scroll view, set up as the web board's empty board at 100 %: what Breezy's edge is measured against
// (docs/superpowers/specs/2026-11-10-breezy-native-reference-design.md).
//
//   BreezyReference --stage 1200x762 --start 0,813 --name push-hold
// Each stroke goes to build/reference/<name>-<n>.json, its path on stdout; r resets to the start, q quits.
//   BreezyReference --zoom --stage 1200x800 --name pinch-out [--replay <stroke.json>]
// A 40,032 pt board that zooms from 25 % to 200 %, as main's Mac board, each stroke a frame track and its events
// (FrameWriter); --replay hands a stroke's events to the window in the app (RawReplay), keeps what they did as
// <name>-replay-<n>.json and quits. REFERENCE_TRACE=1 prints each event it keeps.
//   BreezyReference --edge --stage 1512x949 --name edge-hold
// --zoom on the edge mode's 2,388 pt board, with AppKit's band at each edge (#334).

let boardSide: CGFloat = 2388

final class Board: NSView {
  override var isFlipped: Bool { true }

  override func draw(_ dirty: NSRect) {
    NSColor.black.setFill()
    dirty.fill()
    NSColor(white: 0.35, alpha: 1).setFill()
    let step: CGFloat = 25
    var y = (dirty.minY / step).rounded(.down) * step
    while y <= dirty.maxY {
      var x = (dirty.minX / step).rounded(.down) * step
      while x <= dirty.maxX {
        NSRect(x: x - 1, y: y - 1, width: 2, height: 2).fill()
        x += step
      }
      y += step
    }
    // a bar at the board's left edge, for tracking on screen
    NSColor.red.setFill()
    NSRect(x: 0, y: 0, width: 4, height: boardSide).fill()
  }
}

/// --zoom's board: a layer's colour, nothing drawn. A drawn 40,032 pt board starved a live pinch out to a frame each 30–60
/// ms: each step out redrew the whole view at the board's own scale, about 90 Mpx at 25 % on Retina.
final class PlainBoard: NSView {
  override var isFlipped: Bool { true }
  override var wantsUpdateLayer: Bool { true }
  override func updateLayer() { layer?.backgroundColor = NSColor.black.cgColor }
}

/// --zoom's dots, as GridView drew them before 9a8e3131: one dot replicated across and down in the view's space, over the board only and
/// hidden below 40 %, so a zoom step sets a spacing and draws nothing.
final class ZoomGrid: NSView {
  private let rows = CAReplicatorLayer(), columns = CAReplicatorLayer(), dot = CALayer()
  private let diameter: CGFloat = 1.8, step: CGFloat = 24

  override init(frame: NSRect) {
    super.init(frame: frame)
    wantsLayer = true
    layer!.masksToBounds = true
    dot.cornerRadius = diameter / 2
    dot.backgroundColor = NSColor(white: 0.35, alpha: 1).cgColor
    columns.addSublayer(dot)
    rows.addSublayer(columns)
    layer!.addSublayer(rows)
  }

  required init?(coder: NSCoder) { fatalError() }

  override var isFlipped: Bool { true }
  override func hitTest(_ point: NSPoint) -> NSView? { nil }

  func update(_ scroll: NSScrollView) {
    let clip = scroll.contentView, z = scroll.magnification, o = clip.bounds.origin, board = scroll.documentView!.bounds
    CATransaction.begin()
    CATransaction.setDisableActions(true)
    // the board's part of the view, in view points
    let shown = NSRect(x: (board.minX - o.x) * z, y: (board.minY - o.y) * z, width: board.width * z, height: board.height * z)
      .intersection(NSRect(origin: .zero, size: clip.frame.size))
    frame = NSRect(origin: NSPoint(x: clip.frame.minX + shown.minX, y: clip.frame.minY + shown.minY), size: shown.size)
    rows.isHidden = z < 0.4 || shown.isEmpty
    let t = step * z
    let fx = ((board.minX - o.x) * z - shown.minX).truncatingRemainder(dividingBy: t)
    let fy = ((board.minY - o.y) * z - shown.minY).truncatingRemainder(dividingBy: t)
    let f = NSRect(x: fx - 2 * t, y: fy - 2 * t, width: shown.width + 4 * t, height: shown.height + 4 * t)
    rows.frame = f
    rows.instanceCount = Int((f.height / t).rounded(.up))
    rows.instanceTransform = CATransform3DMakeTranslation(0, t, 0)
    columns.frame = NSRect(x: 0, y: 0, width: f.width, height: t)
    columns.instanceCount = Int((f.width / t).rounded(.up))
    columns.instanceTransform = CATransform3DMakeTranslation(t, 0, 0)
    dot.frame = NSRect(x: -diameter / 2, y: -diameter / 2, width: diameter, height: diameter)
    CATransaction.commit()
  }
}

/// Sees each scroll event. Overriding scrollWheel also turns off responsive scrolling, which took a gesture's events
/// after the first on a background thread, past local monitors and NSApplication alike: they saw 1 of a replayed
/// push's 41. Breezy's BoardScrollView overrides it too.
final class RecordingScrollView: NSScrollView {
  var onScroll: ((NSEvent) -> Void)?
  var onMagnify: ((NSEvent) -> Void)?
  override func scrollWheel(with e: NSEvent) {
    onScroll?(e)
    super.scrollWheel(with: e)
  }
  override func magnify(with e: NSEvent) {
    onMagnify?(e)
    super.magnify(with: e)
  }
  override func smartMagnify(with e: NSEvent) {
    onMagnify?(e)
    super.smartMagnify(with: e)
  }
}

final class Reference: NSObject, NSApplicationDelegate {
  let stage: CGSize, start: CGPoint, name: String, out: URL
  var window: NSWindow!
  /// `--stock` measures NSScrollView as it comes, responsive scrolling on: it sees a gesture's first event alone, so
  /// each stroke runs 4 s.
  let stock: Bool
  lazy var scroll: NSScrollView = stock ? NSScrollView() : RecordingScrollView()
  var recorder: StrokeRecorder
  var link: CADisplayLink?
  var count = 0
  var saved = 0
  /// --zoom: a board to pinch, as main's Mac board, recorded as frames.
  let zoom: Bool
  /// --edge: --zoom on a bounded board.
  let edge: Bool
  let replay: String?
  /// When the replay handed its events over, kept with its stroke.
  var handed: RawReplay.Timing?
  var writer: FrameWriter

  init(arguments: [String]) {
    func value(_ key: String) -> String? { arguments.firstIndex(of: key).map { arguments[$0 + 1] } }
    let s = (value("--stage") ?? "1200x762").split(separator: "x").compactMap { Double($0) }
    let p = (value("--start") ?? "0,813").split(separator: ",").compactMap { Double($0) }
    stage = CGSize(width: s[0], height: s[1])
    start = CGPoint(x: p[0], y: p[1])
    name = value("--name") ?? "stroke"
    stock = arguments.contains("--stock")
    edge = arguments.contains("--edge")
    zoom = arguments.contains("--zoom") || edge
    replay = value("--replay")
    writer = FrameWriter(name: name)
    // built into the repo's build/, as `open` starts it in /
    let repo = Bundle.main.bundlePath.components(separatedBy: "/build/").first ?? FileManager.default.currentDirectoryPath
    out = URL(fileURLWithPath: value("--out") ?? repo + "/build/reference")
    recorder = StrokeRecorder(name: name, stage: stage, start: start, endAfter: stock ? 4000 : nil)
  }

  func applicationDidFinishLaunching(_ note: Notification) {
    if zoom { return zoomMode() }
    window = NSWindow(contentRect: NSRect(origin: .zero, size: stage), styleMask: [.titled, .closable], backing: .buffered, defer: false)
    window.title = "Breezy Reference — \(name)"
    scroll.hasHorizontalScroller = false
    scroll.hasVerticalScroller = false
    scroll.horizontalScrollElasticity = .allowed
    scroll.verticalScrollElasticity = .allowed
    scroll.backgroundColor = NSColor(red: 0x1c / 255, green: 0x1c / 255, blue: 0x1e / 255, alpha: 1)
    scroll.documentView = Board(frame: NSRect(x: 0, y: 0, width: boardSide, height: boardSide))
    window.contentView = scroll
    window.center()
    window.makeKeyAndOrderFront(nil)
    NSApp.activate()
    reset()
    if stock {
      NSEvent.addLocalMonitorForEvents(matching: .scrollWheel) { [unowned self] e in
        if let s = recorder.event(t: e.timestamp, dx: e.scrollingDeltaX, dy: e.scrollingDeltaY, phase: e.phase.rawValue, momentum: e.momentumPhase.rawValue) { save(s) }
        return e
      }
    }
    (scroll as? RecordingScrollView)?.onScroll = { [unowned self] e in
      if let s = recorder.event(t: e.timestamp, dx: e.scrollingDeltaX, dy: e.scrollingDeltaY, phase: e.phase.rawValue, momentum: e.momentumPhase.rawValue) { save(s) }
    }
    NSEvent.addLocalMonitorForEvents(matching: .keyDown) { [unowned self] e in
      switch e.charactersIgnoringModifiers {
      case "r": reset(); return nil
      case "q": NSApp.terminate(nil); return nil
      default: return e
      }
    }
    let l = scroll.displayLink(target: self, selector: #selector(tick(_:)))
    l.add(to: .main, forMode: .common)
    link = l
    print("ready")
    fflush(stdout)
  }

  func reset() {
    scroll.contentView.scroll(to: start)
    scroll.reflectScrolledClipView(scroll.contentView)
    recorder = StrokeRecorder(name: name, stage: stage, start: start, endAfter: stock ? 4000 : nil)
  }

  @objc func tick(_ l: CADisplayLink) {
    guard let s = recorder.frame(t: l.timestamp, origin: scroll.contentView.bounds.origin) else { return }
    recorder = StrokeRecorder(name: name, stage: stage, start: start, endAfter: stock ? 4000 : nil)
    save(s)
  }

  func save(_ s: Stroke) {
    try? FileManager.default.createDirectory(at: out, withIntermediateDirectories: true)
    var url: URL
    repeat {
      count += 1
      url = out.appendingPathComponent("\(name)-\(count).json")
    } while FileManager.default.fileExists(atPath: url.path)
    do {
      try JSONEncoder().encode(s).write(to: url)
      saved += 1
      window.title = "Breezy Reference — \(name): \(saved) saved"
      print(url.path)
      fflush(stdout)
    } catch {
      FileHandle.standardError.write(Data("can’t write \(url.path): \(error)\n".utf8))
    }
  }

  // MARK: --zoom

  static let zoomSide: CGFloat = 40032
  static func zoomBoard(side: CGFloat = zoomSide) -> NSView { PlainBoard(frame: NSRect(x: 0, y: 0, width: side, height: side)) }
  /// The strokes the owner makes, chosen with keys 1 to 7 (--edge's 1 to 4), each saved under its own name.
  static let kinds = ["pinch-out-slow", "pinch-out-fast", "pinch-corner", "pinch-in-past-max", "double-tap", "pinch-pan", "lift-mid-band"]
  static let edgeKinds = ["edge-hold", "edge-release", "edge-flick", "edge-pull-back"]
  lazy var kinds = edge ? Self.edgeKinds : Self.kinds
  lazy var kind = name
  let grid = ZoomGrid(frame: .zero)
  var savedOf: [String: Int] = [:]

  func zoomTitle() {
    window.title = "\(kind): \(savedOf[kind] ?? 0) saved — keys 1–\(kinds.count) choose: " + kinds.enumerated().map { "\($0.offset + 1) \($0.element)" }.joined(separator: ", ")
  }

  func zoomMode() {
    window = NSWindow(contentRect: NSRect(origin: .zero, size: stage), styleMask: [.titled, .closable], backing: .buffered, defer: false)
    window.title = "Breezy Reference — \(name)"
    Self.setUpZoom(scroll, edge: edge)
    window.contentView = scroll
    scroll.addSubview(grid, positioned: .above, relativeTo: scroll.contentView)
    scroll.contentView.postsBoundsChangedNotifications = true
    NotificationCenter.default.addObserver(forName: NSView.boundsDidChangeNotification, object: scroll.contentView, queue: nil) { [unowned self] _ in
      MainActor.assumeIsolated { grid.update(scroll) }
    }
    window.center()
    window.makeKeyAndOrderFront(nil)
    NSApp.activate()
    zoomReset()
    if replay == nil { (NSApp as? ReferenceApplication)?.dequeued = { [unowned self] e in observe(e) } }
    NSEvent.addLocalMonitorForEvents(matching: .keyDown) { [unowned self] e in
      switch e.charactersIgnoringModifiers {
      case "r": zoomReset(); return nil
      case "q": NSApp.terminate(nil); return nil
      case let k? where kinds.indices.contains((Int(k) ?? 0) - 1):
        kind = kinds[Int(k)! - 1]
        zoomReset()
        zoomTitle()
        return nil
      default: return e
      }
    }
    zoomTitle()
    let l = scroll.displayLink(target: self, selector: #selector(zoomTick(_:)))
    l.add(to: .main, forMode: .common)
    link = l
    print("ready")
    fflush(stdout)
    guard let replay else { return }
    // a replay that never ends its stroke still ends
    Timer.scheduledTimer(withTimeInterval: 120, repeats: false) { _ in exit(2) }
    DispatchQueue.main.asyncAfter(deadline: .now() + 1) { [self] in
      guard let data = FileManager.default.contents(atPath: replay), let s = try? JSONDecoder().decode(FrameWriter.Stroke.self, from: data) else {
        FileHandle.standardError.write(Data("can’t read \(replay)\n".utf8))
        exit(1)
      }
      zoomReset()
      // where the owner's view was when the stroke began
      scroll.magnification = s.start[0]
      scroll.contentView.scroll(to: NSPoint(x: s.start[1], y: s.start[2]))
      scroll.reflectScrolledClipView(scroll.contentView)
      RawReplay.play(s.raw, recorded: s.window, into: window, observe: { [unowned self] e in observe(e) }) { [unowned self] n, timing in
        handed = timing
        print("handed \(n) of \(s.raw.count)")
        fflush(stdout)
      }
    }
  }

  /// --zoom's scroll view; with `edge`, its board the edge mode's and AppKit's band at every edge, even zoomed out.
  static func setUpZoom(_ scroll: NSScrollView, edge: Bool) {
    scroll.hasHorizontalScroller = true
    scroll.hasVerticalScroller = true
    scroll.allowsMagnification = true
    scroll.minMagnification = 0.25
    scroll.maxMagnification = 2
    // a board pans every way, as Breezy's does (#327): AppKit takes a scroll along the axis it starts on only, by
    // default, which a diagonal recorded here would have held to; the owner's 41 strokes were recorded before this
    scroll.usesPredominantAxisScrolling = false
    if edge {
      scroll.horizontalScrollElasticity = .allowed
      scroll.verticalScrollElasticity = .allowed
    }
    scroll.backgroundColor = NSColor(red: 0x1c / 255, green: 0x1c / 255, blue: 0x1e / 255, alpha: 1)
    scroll.documentView = zoomBoard(side: edge ? boardSide : zoomSide)
    // --board WxH: a document of that size, as a board of Breezy's against its view (scripts/test/mac-looked-off.test.ts)
    if let i = CommandLine.arguments.firstIndex(of: "--board") {
      let s = CommandLine.arguments[i + 1].split(separator: "x").compactMap { Double($0) }
      scroll.documentView = PlainBoard(frame: NSRect(x: 0, y: 0, width: s[0], height: s[1]))
    }
  }

  /// What a --zoom frame shows of `scroll`.
  static func shown(_ scroll: NSScrollView) -> FrameWriter.Shown {
    let clip = scroll.contentView
    return FrameWriter.Shown(zoom: scroll.magnification, cam: clip.bounds.origin, view: clip.frame.size,
                             board: scroll.documentView!.bounds, knobH: scroll.horizontalScroller.map { Double($0.knobProportion) },
                             knobV: scroll.verticalScroller.map { Double($0.knobProportion) },
                             knobHAt: scroll.horizontalScroller.map { $0.doubleValue }, knobVAt: scroll.verticalScroller.map { $0.doubleValue })
  }

  static let gestures: NSEvent.EventTypeMask = [.magnify, .smartMagnify, .scrollWheel, .rotate, .swipe, .gesture, .beginGesture, .endGesture]

  /// Keeps `e` in the stroke: what the app takes from its queue, and what a replay hands the window, which skips it.
  func observe(_ e: NSEvent) {
    guard Self.gestures.contains(NSEvent.EventTypeMask(type: e.type)) else { return }
    let t = CACurrentMediaTime(), at = viewPoint(e), raw = e.cgEvent?.data as Data?
    if ProcessInfo.processInfo.environment["REFERENCE_TRACE"] != nil {
      let m = e.type == .magnify ? e.magnification : 0, mp = e.type == .scrollWheel ? e.momentumPhase.rawValue : 0
      print(String(format: "%.3f type %d phase %d momentum %d mag %.4f zoom %.4f", t, e.type.rawValue, e.phase.rawValue, mp, m, scroll.magnification))
      fflush(stdout)
    }
    switch e.type {
    case .magnify:
      let phase: FrameWriter.Phase = e.phase.contains(.began) ? .began : e.phase.contains(.ended) || e.phase.contains(.cancelled) ? .ended : .changed
      writer.magnify(t: t, by: e.magnification, phase: phase, at: at, raw: raw)
    case .smartMagnify: writer.magnify(t: t, by: 0, phase: .ended, at: at, raw: raw)
    case .scrollWheel:
      writer.scroll(t: t, dx: e.scrollingDeltaX, dy: e.scrollingDeltaY, phase: e.phase.rawValue, momentum: e.momentumPhase.rawValue, at: at, raw: raw)
    default: writer.other(t: t, at: at, raw: raw)
    }
  }

  /// Where `e` was, in the view's points from its top left.
  func viewPoint(_ e: NSEvent) -> CGPoint {
    let clip = scroll.contentView, q = clip.convert(MainActor.assumeIsolated { RawReplay.inWindow(e, of: window) }, from: nil), z = scroll.magnification
    return CGPoint(x: (q.x - clip.bounds.minX) * z, y: (q.y - clip.bounds.minY) * z)
  }

  func zoomReset() {
    // from 100 %, a fast pinch runs out of the fingers' spread at about 26 %, before AppKit's band past 25 %
    let z: CGFloat = ["pinch-out-fast", "pinch-corner", "lift-mid-band"].contains(kind) ? 0.5 : 1
    scroll.magnification = z
    let side = scroll.documentView!.bounds.width
    let at = kind == "pinch-corner" ? NSPoint.zero : NSPoint(x: side / 2 - stage.width / z / 2, y: side / 2 - stage.height / z / 2)
    scroll.contentView.scroll(to: at)
    scroll.reflectScrolledClipView(scroll.contentView)
    writer = FrameWriter(name: kind)
    writer.window = MainActor.assumeIsolated { RawReplay.cgFrame(window) }
  }

  @objc func zoomTick(_ l: CADisplayLink) {
    guard let s = writer.frame(t: l.timestamp, shown: Self.shown(scroll)) else { return }
    writer = FrameWriter(name: kind)
    writer.window = MainActor.assumeIsolated { RawReplay.cgFrame(window) }
    saveZoom(s)
  }

  func saveZoom(_ made: FrameWriter.Stroke) {
    var s = made
    s.replay = handed
    try? FileManager.default.createDirectory(at: out, withIntermediateDirectories: true)
    let base = replay == nil ? kind : "\(kind)-replay"
    var url: URL
    repeat {
      count += 1
      url = out.appendingPathComponent("\(base)-\(count).json")
    } while FileManager.default.fileExists(atPath: url.path)
    do {
      try JSONEncoder().encode(s).write(to: url)
      savedOf[kind, default: 0] += 1
      zoomTitle()
      print(url.path)
      fflush(stdout)
      if replay != nil { NSApp.terminate(nil) }
    } catch {
      FileHandle.standardError.write(Data("can’t write \(url.path): \(error)\n".utf8))
    }
  }

  func applicationShouldTerminateAfterLastWindowClosed(_ app: NSApplication) -> Bool { true }
}

/// Hands on each event taken from the queue. NSScrollView takes a pinch's later events itself, which skips local monitors,
/// sendEvent and its overrides: the end of 7 of 8 fast pinches reached none of them, and each was taken here.
final class ReferenceApplication: NSApplication {
  var dequeued: ((NSEvent) -> Void)?

  override func nextEvent(matching mask: NSEvent.EventTypeMask, until date: Date?, inMode mode: RunLoop.Mode, dequeue: Bool) -> NSEvent? {
    let e = super.nextEvent(matching: mask, until: date, inMode: mode, dequeue: dequeue)
    if dequeue, let e { dequeued?(e) }
    return e
  }
}

@main
enum ReferenceMain {
  static func main() {
    let app = ReferenceApplication.shared
    // the test host runs no window of its own
    guard ProcessInfo.processInfo.environment["XCTestConfigurationFilePath"] == nil else { return app.run() }
    let delegate = Reference(arguments: CommandLine.arguments)
    app.delegate = delegate
    app.setActivationPolicy(.regular)
    app.run()
  }
}
