import UIKit

// UIKit's own scroll view, set up as Breezy's board: what the web's touch pans and pinches on the iPhone are measured
// against (docs/superpowers/specs/2026-11-11-breezy-native-reference-2-design.md).
//
//   xcrun simctl launch --console UDID local.breezy.reference.ios --start 1,-187,-300 --frame 0,50,375,650 --name pan --out FILE
//
// --start is the zoom and the world point at the view's top left, the world's origin at the board's centre, as on the
// web's ?reference&wide; --frame the scroll view's place on the screen; --board the board's side; --rate its
// deceleration rate. Says "ready", then the file's path once the stroke there is written. No hands needed.

/// Hears every touch, which a scroll view's recognizers take from its views.
final class TouchWindow: UIWindow {
  var onTouch: ((UITouch) -> Void)?

  override func sendEvent(_ event: UIEvent) {
    if event.type == .touches { event.allTouches?.forEach { onTouch?($0) } }
    super.sendEvent(event)
  }
}

final class Reference: UIViewController {
  let options: Options
  var scroll: BoardScroll!
  lazy var writer = TouchWriter(name: options.name)
  private var ids: [ObjectIdentifier: Int] = [:]
  private var made = 0

  init(options: Options) {
    self.options = options
    super.init(nibName: nil, bundle: nil)
  }

  required init?(coder: NSCoder) { fatalError() }

  override var prefersStatusBarHidden: Bool { true }

  override func viewDidLoad() {
    view.backgroundColor = .darkGray
    scroll = BoardScroll(frame: options.frame ?? UIScreen.main.bounds, side: options.board, rate: options.rate)
    view.addSubview(scroll)
    scroll.show(zoom: options.zoom, cam: options.cam)
    CADisplayLink(target: self, selector: #selector(tick(_:))).add(to: .main, forMode: .common)
  }

  override func viewDidAppear(_ animated: Bool) {
    (view.window as? TouchWindow)?.onTouch = { [unowned self] in touched($0) }
    // said once it has drawn, and takes touches
    DispatchQueue.main.asyncAfter(deadline: .now() + 0.5) { self.say("ready") }
  }

  private func say(_ s: String) {
    print(s)
    fflush(stdout)
  }

  func touched(_ touch: UITouch) {
    let key = ObjectIdentifier(touch), phase: TouchWriter.Phase
    switch touch.phase {
    case .began:
      ids[key] = made
      made += 1
      phase = .down
    case .moved: phase = .move
    case .ended: phase = .up
    case .cancelled: phase = .cancel
    default: return
    }
    guard let id = ids[key] else { return }
    let p = touch.location(in: view)
    writer.touch(t: touch.timestamp, id: id, phase: phase, at: CGPoint(x: p.x - scroll.frame.minX, y: p.y - scroll.frame.minY))
    if phase == .up || phase == .cancel { ids[key] = nil }
  }

  @objc func tick(_ link: CADisplayLink) {
    let pinch = scroll.pinchGestureRecognizer?.state
    guard let s = writer.frame(t: link.timestamp, shown: scroll.shown, zooming: pinch == .began || pinch == .changed) else { return }
    writer = TouchWriter(name: options.name)
    guard let out = options.out else { return }
    do {
      try JSONEncoder().encode(s).write(to: URL(fileURLWithPath: out))
      say(out)
    } catch {
      say("can’t write \(out): \(error)")
    }
  }
}

final class SceneDelegate: UIResponder, UIWindowSceneDelegate {
  var window: UIWindow?

  func scene(_ scene: UIScene, willConnectTo session: UISceneSession, options _: UIScene.ConnectionOptions) {
    guard let scene = scene as? UIWindowScene else { return }
    let w = TouchWindow(windowScene: scene)
    w.rootViewController = Reference(options: Options(arguments: CommandLine.arguments))
    w.makeKeyAndVisible()
    window = w
  }
}

@main
final class ReferenceIOSApp: UIResponder, UIApplicationDelegate {
  func application(_ app: UIApplication, configurationForConnecting session: UISceneSession, options: UIScene.ConnectionOptions) -> UISceneConfiguration {
    let c = UISceneConfiguration(name: nil, sessionRole: session.role)
    c.delegateClass = SceneDelegate.self
    return c
  }
}
