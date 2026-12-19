import UIKit

/// What the launch arguments ask for (ReferenceIOSApp.swift).
struct Options {
  var zoom = 1.0, cam = CGPoint(x: -187, y: -300)
  var frame: CGRect?
  var board = 40032.0
  var name = "stroke"
  var out: String?
  var rate = UIScrollView.DecelerationRate.normal

  init(arguments: [String]) {
    func value(_ key: String) -> String? { arguments.firstIndex(of: key).flatMap { $0 + 1 < arguments.count ? arguments[$0 + 1] : nil } }
    func numbers(_ key: String, _ n: Int) -> [Double]? {
      value(key).map { $0.split(separator: ",").compactMap { Double($0) } }.flatMap { $0.count == n ? $0 : nil }
    }
    if let s = numbers("--start", 3) { zoom = s[0]; cam = CGPoint(x: s[1], y: s[2]) }
    if let f = numbers("--frame", 4) { frame = CGRect(x: f[0], y: f[1], width: f[2], height: f[3]) }
    if let b = numbers("--board", 1) { board = b[0] }
    if let r = numbers("--rate", 1) { rate = UIScrollView.DecelerationRate(rawValue: r[0]) }
    name = value("--name") ?? name
    out = value("--out")
  }
}

/// A board `side` points square in a scroll view with Breezy's limits (web/camera.ts).
final class BoardScroll: UIScrollView, UIScrollViewDelegate {
  let board: UIView

  init(frame: CGRect, side: Double, rate: DecelerationRate = .normal) {
    // a colour and nothing drawn: the Mac's reference starved its pinches by drawing (#302)
    board = UIView(frame: CGRect(x: 0, y: 0, width: side, height: side))
    board.backgroundColor = .black
    super.init(frame: frame)
    backgroundColor = UIColor(red: 0x1c / 255, green: 0x1c / 255, blue: 0x1e / 255, alpha: 1)
    contentInsetAdjustmentBehavior = .never
    showsHorizontalScrollIndicator = false
    showsVerticalScrollIndicator = false
    alwaysBounceHorizontal = true
    alwaysBounceVertical = true
    bouncesZoom = true
    minimumZoomScale = 0.25
    maximumZoomScale = 2
    decelerationRate = rate
    addSubview(board)
    contentSize = board.bounds.size
    delegate = self
  }

  required init?(coder: NSCoder) { fatalError() }

  func viewForZooming(in scrollView: UIScrollView) -> UIView? { board }

  /// Shows world point `cam` at the top left at `zoom`, the world's origin at the board's centre.
  func show(zoom: Double, cam: CGPoint) {
    zoomScale = zoom
    let half = board.bounds.width / 2
    contentOffset = CGPoint(x: (cam.x + half) * zoom, y: (cam.y + half) * zoom)
  }

  /// What shows: a spring back animates the layers, whose own values are already where it ends.
  var shown: TouchWriter.Shown {
    func drawn(_ l: CALayer) -> CALayer { l.animationKeys()?.isEmpty == false ? l.presentation() ?? l : l }
    let b = drawn(board.layer), o = drawn(layer).bounds.origin, z = b.frame.width / b.bounds.width, side = b.bounds.width
    return TouchWriter.Shown(zoom: z, cam: CGPoint(x: (o.x - b.frame.minX) / z - side / 2, y: (o.y - b.frame.minY) / z - side / 2),
                             view: bounds.size, board: CGRect(x: -side / 2, y: -side / 2, width: side, height: side))
  }
}
