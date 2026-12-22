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

/// Where this device left each board, by its id: in a file of its own, never synced.
public struct Places {
  private let file: URL
  private var all: [String: Place]

  public init(file: URL) {
    self.file = file
    all = (try? PropertyListDecoder().decode([String: Place].self, from: Data(contentsOf: file))) ?? [:]
  }

  public subscript(board: String) -> Place? {
    get { all[board] }
    set {
      all[board] = newValue
      try? PropertyListEncoder().encode(all).write(to: file, options: .atomic)
    }
  }
}
