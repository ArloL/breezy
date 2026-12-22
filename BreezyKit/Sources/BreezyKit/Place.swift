import Foundation

/// Where a board was left: the world point in the middle of its window, and the zoom.
public struct Place: Codable, Equatable, Sendable {
  public var x: Double
  public var y: Double
  public var zoom: Double

  public init(x: Double, y: Double, zoom: Double) {
    self.x = x
    self.y = y
    self.zoom = zoom
  }

  /// What a window of `w` × `h` screen points shows of a board left here; nil when none of `items` would be in sight.
  public func shown(w: Double, h: Double, items: [Rect]) -> (rect: Rect, zoom: Double)? {
    let z = min(2, max(0.25, zoom)), r = Rect(x: x - w / 2 / z, y: y - h / 2 / z, w: w / z, h: h / z)
    return items.contains(where: r.intersects) ? (r, z) : nil
  }

  /// Alike but for what placing the view rounds.
  public func isNear(_ o: Place) -> Bool { abs(zoom - o.zoom) < 0.001 && abs(x - o.x) < 1 && abs(y - o.y) < 1 }
}
