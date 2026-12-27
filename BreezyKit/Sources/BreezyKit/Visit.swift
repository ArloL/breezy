import Foundation

/// What is new on a board while one is there, as the web app's `Visit` (web/visit.ts): when a card the other added counts
/// as seen, and how long its mark stays. From opening a board, or coming back to the app on it, until leaving either.
/// docs/ui-review/2026-12-26.md, F7.
@MainActor public final class Visit {
  /// How long a card must be in view to be seen, in ms.
  public nonisolated static let seen = 1000.0
  /// How long the board must have stood still to look at what is in view, in ms.
  public nonisolated static let rest = 150.0
  /// Further out than this a card is not read.
  public nonisolated static let legible = 0.5

  /// Whether `r`, in screen points, is in view in `area` at `zoom`: at least half of it, or of as much as there is room for.
  public nonisolated static func inView(_ r: Rect, in area: Rect, zoom: Double) -> Bool {
    let w = min(r.x + r.w, area.x + area.w) - max(r.x, area.x), h = min(r.y + r.h, area.y + area.h) - max(r.y, area.y)
    return zoom >= legible && w > 0 && h > 0 && w * h >= min(r.w, area.w) * min(r.h, area.h) / 2
  }

  /// The new cards not yet seen.
  private var unseen: Set<String> = []
  /// Those of them there as the visit began, or that came unwatched.
  private var waited: Set<String> = []
  /// Seen in this visit, and marked still.
  private var kept: Set<String> = []
  /// Since when each unseen card in view is.
  private var since: [String: Double] = [:]
  /// The cards led to since all were.
  private var led: Set<String> = []

  public init() {}

  /// It ends, and maybe another begins: what was seen is marked no more.
  public func begin() {
    (unseen, waited, kept, led) = ([], [], [], [])
    since = [:]
  }

  /// The cards new here are `ids` now. Those that come `unwatched`, from before the visit or to a window without the keys,
  /// count as there when it began.
  public func now(_ ids: some Sequence<String>, unwatched: Bool) {
    let next = Set(ids).subtracting(kept)
    if unwatched { waited.formUnion(next.subtracting(unseen)) }
    since = since.filter { next.contains($0.key) }
    unseen = next
  }

  /// How many cards are yet to be seen.
  public var left: Int { unseen.count }

  /// The cards to mark.
  public var marked: Set<String> { unseen.union(kept) }

  /// At `t`, in ms, the board at rest, `shows` says which cards are in view, none in a window without the keys; → those
  /// now seen.
  public func look(_ t: Double, _ shows: (String) -> Bool) -> [String] {
    var seen: [String] = []
    for id in unseen {
      if !shows(id) { since[id] = nil }
      else if let s = since[id] { if t - s >= Self.seen { seen.append(id) } }
      else { since[id] = t }
    }
    for id in seen {
      see(id)
      // what came while one was here has been watched come
      if waited.contains(id) { kept.insert(id) }
    }
    return seen
  }

  /// When to look again, by the cards in view; nil for none.
  public var due: Double? { since.values.min().map { $0 + Self.seen } }

  /// The board moves: what was in view may not be.
  public func moved() { since = [:] }

  /// `ids` were selected, so they are marked no more; → those that were yet to be seen.
  public func select(_ ids: some Sequence<String>) -> [String] {
    ids.filter { id in
      kept.remove(id)
      defer { see(id) }
      return unseen.contains(id)
    }
  }

  /// The cards to lead to: those unseen that `shows` doesn't have in view.
  public func away(_ shows: (String) -> Bool) -> [String] { unseen.filter { !shows($0) } }

  /// Which of `ids` to lead to next: the nearest to `from`, by its middle, that wasn't led to yet.
  public func next(_ ids: [String], from: Point, middle: (String) -> Point?) -> String? {
    let at = ids.compactMap { id in middle(id).map { (id: id, by: hypot($0.x - from.x, $0.y - from.y)) } }
      .sorted { ($0.by, $0.id) < ($1.by, $1.id) }
    if at.allSatisfy({ led.contains($0.id) }) { led = [] }
    let id = at.first { !led.contains($0.id) }?.id
    if let id { led.insert(id) }
    return id
  }

  private func see(_ id: String) {
    unseen.remove(id)
    since[id] = nil
  }
}
