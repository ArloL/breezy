import Foundation

/// Where an arrow key points.
public enum Way: Int, CaseIterable, Sendable {
  case up, down, left, right

  var across: Bool { self == .left || self == .right }

  /// How far `b` lies past `a` this way, 0 where they overlap; nil when it doesn't lie further on.
  func past(_ a: Rect, _ b: Rect) -> Double? {
    let (a0, a1, b0, b1) = across ? (a.x, a.x + a.w, b.x, b.x + b.w) : (a.y, a.y + a.h, b.y, b.y + b.h)
    switch self {
    case .down, .right: return b0 > a0 && b1 > a1 ? max(0, b0 - a1) : nil
    case .up, .left: return b0 < a0 && b1 < a1 ? max(0, a0 - b1) : nil
    }
  }

  /// How far `b` lies beside `a`, crosswise to this way.
  func beside(_ a: Rect, _ b: Rect) -> (gap: Double, middles: Double) {
    let (a0, a1, b0, b1) = across ? (a.y, a.y + a.h, b.y, b.y + b.h) : (a.x, a.x + a.w, b.x, b.x + b.w)
    return (max(0, b0 - a1, a0 - b1), abs(a0 + a1 - b0 - b1) / 2)
  }
}

/// The board by the arrow keys: from card to card, and a card from place to place.
extension CanvasCore {
  /// Selects the next card or empty lane that way, or with nothing selected the one selected last, else the first in
  /// `view`; with `extend` it joins the selection, or the last one leaves it on the way back. From the top card of a lane
  /// ↑ goes to the lane itself. What someone else holds is passed over. Gives what it reached; nil during a drag.
  @discardableResult public func step(_ way: Way, extend: Bool = false, in view: Rect) -> String? {
    guard drag == nil else { return nil }
    defer { keyed = true }
    let from = reached.last ?? farthest(way) ?? lost
    guard let from else { return land(on: first(in: view), extend: false) }
    guard let to = next(from, way, lanes: !extend) else { return selection.isEmpty ? nil : land(on: from, extend: extend) }
    if extend, reached.count > 1, reached[reached.count - 2] == to {
      selection.remove(from)
      return to
    }
    return land(on: to, extend: extend)
  }

  /// Selects what an arrow would with nothing selected, as the keyboard comes to the board.
  public func enter(in view: Rect) -> String? {
    selection.isEmpty && drag == nil ? land(on: first(in: view), extend: false) : nil
  }

  private func land(on id: String?, extend: Bool) -> String? {
    guard let id else { return nil }
    if let t = turned, t != id { turn(nil) }
    if extend { selection.insert(id) } else { selection = [id] }
    reach(id)
    return id
  }

  private func front(_ c: Card) -> Rect { c.rect(height: heightOf(c.id)) }

  /// Of several selected at once, the one furthest that way.
  private func farthest(_ way: Way) -> String? {
    let b = shown()
    let all = b.cards.filter { selection.contains($0.id) }.map { ($0.id, front($0)) } + b.lanes.filter { selection.contains($0.id) }.map { ($0.id, $0.rect) }
    return all.max { a, b in
      switch way {
      case .up: a.1.y > b.1.y
      case .down: a.1.y < b.1.y
      case .left: a.1.x > b.1.x
      case .right: a.1.x < b.1.x
      }
    }?.0
  }

  /// The card, or without any the lane, selected last, while it shows in `view`; else the one there nearest its top left;
  /// else the nearest to it.
  private func first(in view: Rect) -> String? {
    let b = shown(), t = taken()
    let cards = b.cards.map { ($0.id, front($0)) }.filter { !t.contains($0.0) }
    let lanes = b.lanes.map { ($0.id, Rect(x: $0.x, y: $0.y, w: $0.w, h: Metrics.laneHeader)) }.filter { !t.contains($0.0) }
    let inView = { (s: (String, Rect)) in s.1.seen(in: view) }
    if let rested, (cards + lanes).contains(where: { $0.0 == rested && inView($0) }) { return rested }
    for some in [cards.filter(inView), lanes.filter(inView), cards, lanes] {
      if let s = some.min(by: { hypot($0.1.x - view.x, $0.1.y - view.y) < hypot($1.1.x - view.x, $1.1.y - view.y) }) { return s.0 }
    }
    return nil
  }

  /// What lies next that way from card or lane `id`: in its lane, else in the next lane or the nearest loose card. Lanes
  /// count as wholes, so that a short one isn't passed over from low in a long one.
  private func next(_ id: String, _ way: Way, lanes: Bool) -> String? {
    let b = shown(), t = taken(), own = b.card(id)
    let home = Dictionary(b.cards.map { c in (c.id, b.lanes.first { $0.rect.takes(front(c)) }?.id) }) { a, _ in a }
    let header = b.lane(id).map { Rect(x: $0.x, y: $0.y, w: $0.w, h: Metrics.laneHeader) }
    guard let at = own.map(front) ?? header else { return nil }
    let lane = own == nil ? b.lane(id) : (home[id] ?? nil).flatMap(b.lane)
    let free = b.cards.filter { !t.contains($0.id) && $0.id != id }
    func inside(_ l: Lane) -> [Card] { free.filter { home[$0.id] == l.id } }
    func nearest(_ cards: [Card], _ far: (Card) -> (Double, Double)) -> String? { cards.min { far($0) < far($1) }?.id }

    let mates = lane.map(inside) ?? []
    if let lane {
      if own == nil {
        if way == .down, let c = nearest(mates, { ($0.y, $0.x) }) { return c }
      } else {
        let near = mates.filter { way.past(at, front($0)) != nil && front($0).sharesColumn(with: at) != way.across }
        if let c = nearest(near, { (way.past(at, self.front($0))! + way.beside(at, self.front($0)).gap, abs($0.y - at.y)) }) { return c }
        if way == .up { return lanes && !t.contains(lane.id) ? lane.id : nil }
      }
    }

    let from = lane?.rect ?? at
    /// By how far on it is, and how far aside, which counts twice; above and below a lane only what is in line with it.
    func distance(_ r: Rect, _ from: Rect, asideOf at: Rect) -> (Double, Double)? {
      guard let on = way.past(from, r) else { return nil }
      let aside = way.beside(at, r)
      return lane != nil && !way.across && aside.gap > 0 ? nil : (on + 2 * aside.gap, aside.middles)
    }
    var stops: [(far: (Double, Double), id: String)] = free.filter { home[$0.id]! == nil }.compactMap { c in
      distance(front(c), from, asideOf: at).map { ($0, c.id) }
    }
    for l in b.lanes where l.id != lane?.id {
      guard let far = distance(l.rect, from, asideOf: from) else { continue }
      // from one lane's title to the next one's, but from an empty lane to a card
      let cards = own == nil && way.across && lanes && !mates.isEmpty ? [] : inside(l)
      let into = switch way {
      case .down: nearest(cards) { ($0.y, abs($0.x - at.x)) }
      case .up: nearest(cards) { (-$0.y, abs($0.x - at.x)) }
      case .left, .right: nearest(cards) { c in
          let r = self.front(c), aside = way.beside(at, r)
          return (aside.gap, aside.gap > 0 ? way.past(from, r) ?? 0 : (way.past(from, r) ?? 0) + aside.middles)
        }
      }
      if let id = into ?? (lanes && !t.contains(l.id) ? l.id : nil) { stops.append((far, id)) }
    }
    return stops.min { $0.far < $1.far }?.id
  }

  // MARK: moving

  /// Whether `move` would do anything: with one card selected, and in a lane only where there is a place that way.
  public func canMove(_ way: Way) -> Bool { !editing() && moving(way) != nil }

  /// Moves the one card selected: in a lane past the next card, or to the next column or lane; a loose one a grid step.
  /// With `again`, as a key held down repeats, in the step before.
  @discardableResult public func move(_ way: Way, again: Bool = false) -> Bool {
    guard canMove(way) else { return false }
    model.act(view)
    guard !model.inGesture, let change = moving(way) else { return false }
    model.perform("Move", again: again, change)
    keyed = true
    return true
  }

  private func moving(_ way: Way) -> ((inout Board) -> Void)? {
    guard let id = selectedCard, let c = board.card(id) else { return nil }
    let r = front(c), b = board
    func put(_ x: Double, _ y: Double) -> (inout Board) -> Void {
      { b in if let i = b.cardIndex(id) { (b.cards[i].x, b.cards[i].y) = (x, y) } }
    }
    guard let lane = b.lanes.first(where: { $0.rect.takes(r) }) else {
      let d = [Way.up: (0, -Metrics.grid), .down: (0, Metrics.grid), .left: (-Metrics.grid, 0), .right: (Metrics.grid, 0)][way]!
      let room = Room(base: b.layout(excluding: [id]), heightOf: heightOf)
      return {
        $0.moveCards([Origin(id: id, x: c.x, y: c.y)], dx: d.0, dy: d.1, room: room)
        $0.land([id], room: room)
      }
    }
    if !way.across {
      // its top just past that one's: stacking orders by tops
      let mates = b.cardsInLane(lane.id, heightOf: heightOf).filter { $0.id != id && front($0).sharesColumn(with: r) }
      let past = way == .up ? mates.filter { $0.y < c.y }.map(\.y).max().map { $0 - 1 } : mates.filter { $0.y > c.y }.map(\.y).min().map { $0 + 1 }
      return past.map { put(c.x, $0) }
    }
    let on = way == .right ? 1.0 : -1.0
    let beside = lane.column(for: Rect(x: r.x + on * (r.w + Metrics.grid), y: r.y, w: r.w, h: r.h))
    if (beside - c.x) * on >= r.w { return put(beside, c.y - 0.5) }
    let lanes = b.lanes.compactMap { l in way.past(lane.rect, l.rect).map { ($0 + 2 * way.beside(lane.rect, l.rect).gap, l) } }
    guard let to = lanes.min(by: { $0.0 < $1.0 })?.1 else { return nil }
    let x = to.column(for: Rect(x: way == .right ? to.x : to.x + to.w - r.w, y: 0, w: r.w, h: 0))
    // as high as it was, before a card just there
    return put(x, min(max(c.y - 0.5, to.y + Metrics.stackTop - 1), to.y + to.h - Metrics.grid))
  }
}
