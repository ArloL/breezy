import AppKit
import BreezyKit

/// The dot grid in screen space: one row of dots, drawn into a bitmap and shown by a layer for each row down, so a
/// scroll step only moves those and a zoom step draws one row. A layer for each dot, 13,800 of them at 41 %, halved the
/// rate at which the window server handed events to the app. The dots lie on the board's paper; past its edge, seen only
/// while the view is pulled there, is plain outside, as the web app's.
final class GridView: NSView {
  /// The board, in this view's points.
  private let paper = CALayer()
  private let dots = CALayer()
  private(set) var rows: [CALayer] = []
  private let diameter: CGFloat = 1.8
  private var origin = NSPoint.zero, zoom: CGFloat = 1
  /// The dot's colour in this view's appearance.
  private var ink = CGColor(gray: 0, alpha: 0)
  /// What the rows' bitmap was drawn for.
  private var drawn: (step: CGFloat, width: Int, scale: CGFloat, ink: CGColor)?
  private var row: CGImage?
  // MEASURING ONLY (wide-slow): the grid of before #724, a replicator of a dot across in one of rows down, kept hidden
  // and sized to the zoom on every step as that grid was below 40 %. BREEZY_REP=once sizes it on the first step only,
  // =shown shows it, =small holds it to 100 instances.
  private let oldRows = CAReplicatorLayer(), oldColumns = CAReplicatorLayer(), oldDot = CALayer()
  private let rep = ProcessInfo.processInfo.environment["BREEZY_REP"] ?? ""
  private var repSized = false

  override init(frame: NSRect) {
    super.init(frame: frame)
    wantsLayer = true
    paper.masksToBounds = true
    paper.addSublayer(dots)
    if planted("hidden-replicator") {
      oldDot.cornerRadius = diameter / 2
      oldDot.backgroundColor = CGColor(gray: 0.5, alpha: 1)
      oldColumns.addSublayer(oldDot)
      oldRows.addSublayer(oldColumns)
      paper.addSublayer(oldRows)
    }
    layer!.addSublayer(paper)
  }

  required init?(coder: NSCoder) { fatalError() }

  override var isFlipped: Bool { true }
  override var wantsUpdateLayer: Bool { true }

  override func updateLayer() {
    layer?.backgroundColor = Theme.outside.cgColor
    paper.backgroundColor = Theme.paper.cgColor
    ink = Theme.dot.cgColor
    place()
  }

  override func viewDidChangeEffectiveAppearance() {
    super.viewDidChangeEffectiveAppearance()
    needsDisplay = true
  }

  override func viewDidChangeBackingProperties() {
    super.viewDidChangeBackingProperties()
    place()
  }

  /// What of the view the paper covers.
  var paperFrame: NSRect { paper.isHidden ? .zero : paper.frame }

  /// origin: where the world's origin is in this view; board: the board, in this view's points.
  func update(origin: NSPoint, zoom: CGFloat, board: NSRect) {
    CATransaction.begin()
    CATransaction.setDisableActions(true)
    let shown = board.intersection(bounds.insetBy(dx: -1, dy: -1))
    paper.isHidden = shown.isEmpty
    paper.frame = shown.isEmpty ? .zero : shown
    (self.origin, self.zoom) = (origin, zoom)
    place()
    if planted("hidden-replicator"), !(rep == "once" && repSized) {
      repSized = true
      oldRows.isHidden = rep != "shown"
      let t = CGFloat(Metrics.grid) * zoom
      let fx = origin.x.truncatingRemainder(dividingBy: t), fy = origin.y.truncatingRemainder(dividingBy: t)
      let frame = NSRect(x: fx - 2 * t, y: fy - 2 * t, width: bounds.width + 4 * t, height: bounds.height + 4 * t)
      oldRows.frame = frame.offsetBy(dx: -paper.frame.minX, dy: -paper.frame.minY)
      oldRows.instanceCount = rep == "small" ? 10 : Int((frame.height / t).rounded(.up))
      oldRows.instanceTransform = CATransform3DMakeTranslation(0, t, 0)
      oldColumns.frame = NSRect(x: 0, y: 0, width: frame.width, height: t)
      oldColumns.instanceCount = rep == "small" ? 10 : Int((frame.width / t).rounded(.up))
      oldColumns.instanceTransform = CATransform3DMakeTranslation(t, 0, 0)
      oldDot.frame = NSRect(x: t / 2 - diameter / 2, y: t / 2 - diameter / 2, width: diameter, height: diameter)
    }
    CATransaction.commit()
  }

  private func place() {
    CATransaction.begin()
    CATransaction.setDisableActions(true)
    defer { CATransaction.commit() }
    dots.isHidden = zoom < 0.4
    if dots.isHidden { return }
    let t = CGFloat(Metrics.grid) * zoom, scale = window?.backingScaleFactor ?? 2
    // a cell past each side of the view
    let left = origin.x.truncatingRemainder(dividingBy: t) - 2 * t, top = origin.y.truncatingRemainder(dividingBy: t) - 2 * t
    let across = Int(((bounds.width + 4 * t) / t).rounded(.up)), down = Int(((bounds.height + 4 * t) / t).rounded(.up))
    let width = Int((CGFloat(across) * t * scale).rounded(.up)), height = Int((diameter * scale).rounded(.up)) + 2
    if drawn.map({ $0.step != t || $0.width != width || $0.scale != scale || $0.ink != ink }) ?? true {
      drawn = (t, width, scale, ink)
      row = draw(width: width, height: height, step: t * scale, size: diameter * scale)
      for l in rows { l.contents = row }
    }
    while rows.count < down {
      let l = CALayer()
      l.contents = row
      dots.addSublayer(l)
      rows.append(l)
    }
    while rows.count > down { rows.removeLast().removeFromSuperlayer() }
    // on whole pixels, as the view scrolls, so the bitmap stays sharp
    func whole(_ v: CGFloat) -> CGFloat { (v * scale).rounded() / scale }
    let x = whole(left) - paper.frame.minX, size = CGSize(width: CGFloat(width) / scale, height: CGFloat(height) / scale)
    for (i, l) in rows.enumerated() {
      let y = whole(top + (CGFloat(i) + 0.5) * t - size.height / 2) - paper.frame.minY
      l.frame = CGRect(origin: CGPoint(x: x, y: y), size: size)
    }
  }

  /// A row of dots, one in the middle of each cell; in pixels.
  private func draw(width: Int, height: Int, step: CGFloat, size: CGFloat) -> CGImage? {
    guard let c = CGContext(data: nil, width: width, height: height, bitsPerComponent: 8, bytesPerRow: 0,
                            space: CGColorSpace(name: CGColorSpace.sRGB)!,
                            bitmapInfo: CGImageAlphaInfo.premultipliedFirst.rawValue | CGBitmapInfo.byteOrder32Little.rawValue)
    else { return nil }
    c.setFillColor(ink)
    var x = step / 2
    while x < CGFloat(width) {
      c.fillEllipse(in: CGRect(x: x - size / 2, y: (CGFloat(height) - size) / 2, width: size, height: size))
      x += step
    }
    return c.makeImage()
  }
}
