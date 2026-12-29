import Foundation

/// What the other did to a card.
public enum News: Hashable, Sendable {
  case new(String)
  /// A side with a text one hasn't seen: with another text it is other news.
  case changed(Look)

  public var id: String {
    switch self {
    case .new(let id): id
    case .changed(let look): look.id
    }
  }

  var ofBack: Bool { if case .changed(let look) = self { look.side == "notes" } else { false } }
}

/// What is new on a board while one is there, as the web app's `Visit` (web/visit.ts): when a card the other added, or a
/// side they changed, counts as seen, and how long its mark stays. From opening a board, or coming back to the app on it,
/// until leaving either.
/// docs/ui-review/2026-12-26.md, F7.
@MainActor public final class Visit {
  /// How long a card, or its side, must be in view to be seen, in ms.
  public nonisolated static let seen = 1000.0
  /// How long the board must have stood still to look at what is in view, in ms.
  public nonisolated static let rest = 150.0
  /// How long the board must then have been looked at for the button to lead on, in ms, and what is in view to count as
  /// seen by that: 0.3 s after its glide has ended, which is some while after it looks still.
  public nonisolated static let pass = 150.0
  /// Further out than this a card is not read.
  public nonisolated static let legible = 0.5

  /// Whether `r`, in screen points, is in view in `area` at `zoom`: at least half of it, or of as much as there is room for.
  public nonisolated static func inView(_ r: Rect, in area: Rect, zoom: Double) -> Bool {
    let w = min(r.x + r.w, area.x + area.w) - max(r.x, area.x), h = min(r.y + r.h, area.y + area.h) - max(r.y, area.y)
    return zoom >= legible && w > 0 && h > 0 && w * h >= min(r.w, area.w) * min(r.h, area.h) / 2
  }

  /// Whether the tag of the card at `r`, in screen points, is in view in `area`, by the middle of "New", 14 in from the
  /// card's right edge, and not under `over`; a longer tag shows by more than half there.
  public nonisolated static func tagInView(_ r: Rect, in area: Rect, under over: Rect? = nil) -> Bool {
    let x = r.x + r.w - 14
    return area.contains(x, r.y) && over?.contains(x, r.y) != true
  }

  /// Where on the screen the top left of a card of this size goes to be seen in `area`: its middle in the middle, or with
  /// no room for all of it the top or right edge in view, as its tag is there.
  public nonisolated static func leadTo(w: Double, h: Double, in area: Rect) -> Point {
    Point(x: w + 32 > area.w ? area.x + area.w - 16 - w : area.x + (area.w - w) / 2,
          y: h + 32 > area.h ? area.y + 16 : area.y + (area.h - h) / 2)
  }

  /// The news not yet seen.
  private var unseen: Set<News> = []
  /// Those of them there as the visit began, or that came unwatched.
  private var waited: Set<News> = []
  /// Seen in this visit, and marked still.
  private var kept: Set<News> = []
  /// Since when each of the unseen in view is.
  private var since: [News: Double] = [:]
  /// The cards someone else has, and may be writing on still: none is seen until they let go, or their next words would
  /// make a new one a changed one.
  public var held: Set<String> = [] { didSet { since = since.filter { !held.contains($0.key.id) } } }
  /// The cards led to since all were.
  private var led: Set<String> = []
  /// What the button led on from unseen, as its card showed its other side or someone else had it.
  private var skipped: Set<News> = []
  /// Since when the board is looked at, at rest; nil as it moves.
  private var still: Double?
  /// Whether a tap on the button waits for the board to have rested.
  private var early = false

  public init() {}

  /// It ends, and maybe another begins: what was seen is marked no more.
  public func begin() {
    (unseen, waited, kept, led, skipped) = ([], [], [], [], [])
    early = false
    moved()
  }

  /// What is new here is `news` now. What comes `unwatched`, from before the visit or to a window without the keys, counts
  /// as there when it began. What was seen is marked no more once `past`: its side has another text by now.
  public func now(_ news: some Sequence<News>, unwatched: Bool, past: (Look) -> Bool = { _ in false }) {
    kept = kept.filter { if case .changed(let look) = $0 { !past(look) } else { true } }
    let next = Set(news).subtracting(kept)
    if unwatched { waited.formUnion(next.subtracting(unseen)) }
    since = since.filter { next.contains($0.key) }
    unseen = next
  }

  /// How many cards are yet to be seen.
  public var left: Int { Set(unseen.map(\.id)).count }

  /// What to mark.
  public var marked: Set<News> { unseen.union(kept) }

  /// What the tag on each card marked says, by card, with card `turned` showing its back: which side is changed of those
  /// yet to be seen, or of all once none is; none on those `held` that are only changed.
  public func tags(turned: String?) -> [String: String] {
    Dictionary(grouping: marked, by: \.id).compactMapValues { news in
      let id = news[0].id
      if news.contains(.new(id)) { return "New" }
      if held.contains(id) { return nil }
      let left = news.filter(unseen.contains)
      return (left.isEmpty ? news : left).allSatisfy(\.ofBack) && id != turned ? "Back changed" : "Changed"
    }
  }

  /// At `t`, in ms, the board at rest, `shows` says what is in view, nothing in a window without the keys; → what is
  /// now seen.
  public func look(_ t: Double, _ shows: (News) -> Bool) -> [News] {
    still = still ?? t
    var seen: [News] = []
    for n in unseen {
      if held.contains(n.id) || !shows(n) { since[n] = nil }
      else if let s = since[n] { if t - s >= Self.seen { seen.append(n) } }
      else { since[n] = t }
    }
    watched(seen)
    return seen
  }

  /// Whether at `t` the board has been at rest for long enough to lead on from what it shows.
  public func rested(_ t: Double) -> Bool { still.map { t - $0 >= Self.pass } ?? false }

  /// The button is tapped at `t`, the board still where it last led; → whether it leads on. Before one can have seen what is
  /// there it doesn't, but such a tap is kept until then once the board `looks` still: one, however many come.
  public func tap(_ t: Double, looks: Bool) -> Bool {
    let now = rested(t)
    early = !now && (early || looks)
    return now
  }

  /// Whether the tap kept is to be carried out at `t`: once.
  public func tapped(_ t: Double) -> Bool {
    guard early, rested(t) else { return false }
    early = false
    return true
  }

  /// One does something else: the tap kept is no more.
  public func untap() { early = false }

  /// At `t` the button leads on from the cards `shows` has in view; → what is now seen. What can't be, for the side its card
  /// shows or who has it, stays unseen, and the button leads back to it only once it can.
  public func pass(_ t: Double, _ shows: (String) -> Bool) -> [News] {
    guard rested(t) else { return [] }
    let here = unseen.filter { shows($0.id) }, seen = here.filter { t - (since[$0] ?? t) >= Self.pass }
    watched(Array(seen))
    skipped.formUnion(here.subtracting(seen))
    return Array(seen)
  }

  /// When to look again, by what is in view and the tap kept; nil for neither.
  public var due: Double? {
    [since.values.min().map { $0 + Self.seen }, early ? still.map { $0 + Self.pass } : nil].compactMap(\.self).min()
  }

  /// The board moves: what was in view may not be.
  public func moved() { (since, still) = ([:], nil) }

  /// The cards of `news` were selected, so it is marked no more; → what was yet to be seen.
  public func select(_ news: some Sequence<News>) -> [News] {
    news.filter { !held.contains($0.id) }.filter { n in
      kept.remove(n)
      defer { see(n) }
      return unseen.contains(n)
    }
  }

  /// The cards to lead to: those with something unseen that `shows` doesn't have in view, whichever side they show, but for
  /// what the button led on from and still can't be seen there: `faces` says whether the side it is about shows.
  public func away(_ shows: (String) -> Bool, faces: (News) -> Bool = { _ in true }) -> [String] {
    Set(unseen.filter { !skipped.contains($0) || !held.contains($0.id) && faces($0) }.map(\.id)).filter { !shows($0) }
  }

  /// Which of `ids` to lead to next: the nearest to `from`, by its middle, that wasn't led to yet.
  public func next(_ ids: [String], from: Point, middle: (String) -> Point?) -> String? {
    let at = ids.compactMap { id in middle(id).map { (id: id, by: hypot($0.x - from.x, $0.y - from.y)) } }
      .sorted { ($0.by, $0.id) < ($1.by, $1.id) }
    if at.allSatisfy({ led.contains($0.id) }) { led = [] }
    let id = at.first { !led.contains($0.id) }?.id
    if let id { led.insert(id) }
    return id
  }

  /// `news` was in view for long enough.
  private func watched(_ news: [News]) {
    for n in news {
      see(n)
      // what came while one was here has been watched come, and a back one turned up for has been gone to
      if waited.contains(n), !n.ofBack { kept.insert(n) }
    }
  }

  private func see(_ n: News) {
    unseen.remove(n)
    since[n] = nil
  }
}
