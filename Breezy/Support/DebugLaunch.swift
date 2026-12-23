import AppKit
import BreezyKit

/// Launch arguments for scripted checks. With -BreezyBoard <file> the app loads that board's JSON
/// into a store in a fresh temporary folder, or in -BreezyStore <dir>, and opens it;
/// -BreezyCapture <png> writes a window capture after 1.5 s and quits; -BreezyBench <json> runs the
/// benchmark and quits; -BreezyAppearance light|dark|switch fixes the appearance, or starts light
/// and switches to dark before the capture; -BreezyTurn any turns over the first card with notes;
/// -BreezyEdit any starts editing the first card; -BreezySelfTest <check> runs a SelfTest check, writing its verdict to
/// -BreezySelfTestOut <file> too, and its steps' captures to -BreezyShots <dir> where it takes them, once -BreezySelfTestGo
/// <file> exists if given; -BreezyReplay
/// <stroke> -BreezyReplayOut <json> replays a reference stroke and keeps its recording (Replay); -BreezyControl <port>
/// takes scenario commands on that port, with no board open, in a fresh store as the others; -BreezyDirect any opens direct
/// channels to the others on a board, which none of -BreezyBoard, -BreezyControl and -BreezyStore does in a Debug build without it.
/// A build whose bundle id isn't the installed app's gets a fresh store and no direct channels without any argument.
enum DebugLaunch {
  private static let defaults = UserDefaults.standard
  static var board: String? { defaults.string(forKey: "BreezyBoard") }
  /// Release builds take no commands: the port answers anyone on this Mac.
  static var control: UInt16? {
    #if DEBUG
    defaults.string(forKey: "BreezyControl").flatMap { UInt16($0) }
    #else
    nil
    #endif
  }
  static var active: Bool { board != nil || control != nil }

  /// Release builds with the installed app's id always may.
  static var direct: Bool {
    opensDirectChannels(bundleID: Bundle.main.bundleIdentifier) {
      #if DEBUG
      defaults.string(forKey: $0)
      #else
      $0 == "BreezyDirect" ? defaults.string(forKey: $0) : nil
      #endif
    }
  }

  private static let installedDirectory =
    FileManager.default.urls(for: .applicationSupportDirectory, in: .userDomainMask)[0].appendingPathComponent("Breezy")

  /// Where the store lives: -BreezyStore <dir>, a fresh temporary folder for scripted checks and for copies under another
  /// bundle id, else Application Support.
  static let storeDirectory: URL = {
    // through `control`, as Release builds ignore -BreezyControl
    let place = storePlace(bundleID: Bundle.main.bundleIdentifier) {
      $0 == "BreezyControl" ? control.map(String.init) : defaults.string(forKey: $0)
    }
    switch place {
    case .given(let dir): return URL(fileURLWithPath: dir)
    case .fresh: return FileManager.default.temporaryDirectory.appendingPathComponent("breezy-\(UUID().uuidString)")
    case .installed: return installedDirectory
    }
  }()

  /// Where That Looked Off keeps its recordings.
  static var lookedOffDirectory: URL {
    (Bundle.main.bundleIdentifier == installedBundleID ? installedDirectory : storeDirectory).appendingPathComponent("looked-off")
  }

  static func start() {
    #if DEBUG
    if let control { MainActor.assumeIsolated { Control.start(port: control) } }
    #endif
    guard let board else { return }
    let appearance = defaults.string(forKey: "BreezyAppearance")
    if appearance == "dark" { NSApp.appearance = NSAppearance(named: .darkAqua) }
    if appearance == "light" || appearance == "switch" { NSApp.appearance = NSAppearance(named: .aqua) }
    let url = URL(fileURLWithPath: board)
    let loaded: Board
    do {
      loaded = try BoardFormat.decode(Data(contentsOf: url))
    } catch {
      print("cannot open \(board): \(error.localizedDescription)")
      exit(1)
    }
    let id = MainActor.assumeIsolated { Library.shared.spaces.local.store.createBoard(title: url.deletingPathExtension().lastPathComponent, contents: loaded) }
    guard let wc = MainActor.assumeIsolated({ Library.shared.open(id) }), let window = wc.window else { exit(1) }
    if appearance == "switch" {
      DispatchQueue.main.asyncAfter(deadline: .now() + 0.8) { NSApp.appearance = NSAppearance(named: .darkAqua) }
    }
    if defaults.string(forKey: "BreezyTurn") != nil {
      DispatchQueue.main.asyncAfter(deadline: .now() + 0.5) { wc.canvas.turn(wc.canvas.board.cards.first { $0.notes != nil }?.id) }
    }
    if defaults.string(forKey: "BreezyEdit") != nil {
      DispatchQueue.main.asyncAfter(deadline: .now() + 0.5) { (wc.canvas.turned ?? wc.canvas.board.cards.first?.id).map { wc.canvas.beginEdit($0) } }
    }
    if let out = defaults.string(forKey: "BreezyBench") {
      let bench = Bench(wc, out: out)
      DispatchQueue.main.asyncAfter(deadline: .now() + 1) { bench.run() }
    }
    if let stroke = defaults.string(forKey: "BreezyReplay"), let out = defaults.string(forKey: "BreezyReplayOut") {
      MainActor.assumeIsolated { Replay.run(stroke, out: out, wc) }
    }
    if let check = defaults.string(forKey: "BreezySelfTest") {
      // the UI tests' go: a check that quit before XCUITest's launch had attached left it waiting 60 s for an app gone
      let go = defaults.string(forKey: "BreezySelfTestGo")
      func start() {
        if let go, !FileManager.default.fileExists(atPath: go) {
          DispatchQueue.main.asyncAfter(deadline: .now() + 0.1, execute: start)
        } else {
          DispatchQueue.main.asyncAfter(deadline: .now() + 1) { SelfTest.run(check, wc) }
        }
      }
      start()
    }
    if let out = defaults.string(forKey: "BreezyCapture") {
      DispatchQueue.main.asyncAfter(deadline: .now() + 1.5) {
        capture(window, to: out)
        exit(0)
      }
    }
  }

  static func capture(_ window: NSWindow, to path: String) {
    guard let image = image(of: window) else { return print("capture failed") }
    try? NSBitmapImageRep(cgImage: image).representation(using: .png, properties: [:])?.write(to: URL(fileURLWithPath: path))
  }

  /// The window as the window server composites it, frame included; an app may capture its own windows.
  /// While another window comes or goes the window server can hand out one with only parts of it drawn, the rest clear,
  /// though the screen shows it whole: it is captured again then, for up to 2 s.
  static func image(of window: NSWindow) -> CGImage? {
    typealias Capture = @convention(c) (CGRect, UInt32, UInt32, UInt32) -> Unmanaged<CGImage>?
    guard let sym = dlsym(UnsafeMutableRawPointer(bitPattern: -2), "CGWindowListCreateImage") else { return nil }
    let create = unsafeBitCast(sym, to: Capture.self), end = Date(timeIntervalSinceNow: 2)
    while true {
      // optionIncludingWindow; boundsIgnoreFraming | bestResolution
      let image = create(.null, 1 << 3, UInt32(window.windowNumber), 1 << 0 | 1 << 3)?.takeRetainedValue()
      guard let image, !isWhole(image, corner: Int(32 * window.backingScaleFactor)), Date() < end else { return image }
      Thread.sleep(forTimeInterval: 0.05)
    }
  }

  /// Whether nothing of a window's capture is clear but its round corners, by every eighth pixel across and down.
  private static func isWhole(_ image: CGImage, corner: Int) -> Bool {
    let w = image.width / 8, h = image.height / 8, corner = corner / 8
    var alpha = [UInt8](repeating: 0, count: w * h)
    guard w > 0, h > 0, let c = CGContext(data: &alpha, width: w, height: h, bitsPerComponent: 8, bytesPerRow: w,
      space: CGColorSpaceCreateDeviceGray(), bitmapInfo: CGImageAlphaInfo.alphaOnly.rawValue) else { return true }
    c.interpolationQuality = .none
    c.draw(image, in: CGRect(x: 0, y: 0, width: w, height: h))
    return alpha.indices.allSatisfy { i in
      let x = i % w, y = i / w
      return alpha[i] > 0 || min(x, w - 1 - x) < corner && min(y, h - 1 - y) < corner
    }
  }
}
