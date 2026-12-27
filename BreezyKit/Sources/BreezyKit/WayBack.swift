import Foundation

/// Where the board was before one wrote on a card, and its way back there, as the web app's `WayBack` (web/way-back.ts):
/// writing pans to the card, and the board stayed there. One writing after another has one way back, from the last to
/// where the board was before the first. It holds only while the board is where the app itself took it: whoever scrolls
/// or zooms it meanwhile leaves it there. Unlike on the web, a card left blank after another leaves the board where that
/// other one shows.
@MainActor public final class WayBack {
  /// What the window shows: the board's point at its top left, and the zoom.
  public struct View: Equatable, Sendable {
    public var x: Double
    public var y: Double
    public var zoom: Double

    public init(x: Double, y: Double, zoom: Double) {
      (self.x, self.y, self.zoom) = (x, y, zoom)
    }

    /// Alike but for what placing the view rounds.
    func isNear(_ o: View) -> Bool { abs(zoom - o.zoom) < 1e-6 && abs(x - o.x) * zoom < 1 && abs(y - o.y) * zoom < 1 }
  }

  /// Where the board is, or a pan under way takes it.
  public var goal: () -> View = { View(x: 0, y: 0, zoom: 1) }
  /// Whether a pan is under way.
  public var moving: () -> Bool = { false }
  /// What of the window shows the board, in screen points from its top left.
  public var area: () -> Rect = { Rect(x: 0, y: 0, w: 0, h: 0) }
  /// Where a card, or a lane's title, is drawn.
  public var rect: (String) -> Rect? = { _ in nil }
  public var selected: () -> Set<String> = { [] }
  /// Whether one writes.
  public var writing: () -> Bool = { false }
  /// Whether a button or fingers hold the board.
  public var pressed: () -> Bool = { false }
  public var go: (View) -> Void = { _ in }
  /// How long after the writing, or a press, the board goes back, in seconds: longer than a double-click's second click
  /// takes to come, as the card it is for must not move away from under it.
  public var pause = 0.6
  /// How many of those a button may stay down: the board is then under it for longer than it was to stay.
  private nonisolated static let held = 4

  /// `line`: where in the card, from its top, the caret was.
  private struct Written {
    var id: String
    var line: (y: Double, h: Double)?
  }

  /// `before`: the last one written before that, and still there; `gone`: the board is on its way back, or there.
  private struct At {
    var last: Written
    var before: Written?
    var from: View
    var to: View
    var gone = false
  }

  private var at: At?
  private let schedule: Schedule
  /// The wait under way; one begun before has nothing more to do.
  private var wait = 0

  public init(schedule: @escaping Schedule = afterOnMain) { self.schedule = schedule }

  private var holds: Bool { at.map { goal().isNear($0.to) } ?? false }
  private var going: Bool { holds && at!.gone && moving() }

  /// Card `id` is about to be written on, or, only after a card, lane `id` named.
  public func begin(_ id: String, lane: Bool = false) {
    wait += 1
    if holds, !at!.gone || going {
      if at!.last.id != id, rect(at!.last.id) != nil { at!.before = at!.last }
      (at!.last, at!.gone) = (Written(id: id), false)
    } else {
      at = lane ? nil : At(last: Written(id: id), from: goal(), to: goal())
    }
  }

  /// Has `move` move the board for the writing, from where the way back still holds.
  public func within<T>(_ move: () -> T) -> T {
    let held = holds, r = move()
    if held { at?.to = goal() }
    return r
  }

  /// The caret's line, `y` from its card's top.
  public func wrote(y: Double, h: Double) { at?.last.line = (y, h) }

  /// The writing ended: the board goes back soon.
  public func soon() { if at?.gone == false { later() } }

  /// A press stops the board where it is, by `stop`, and has it go back later.
  public func press(_ stop: () -> Void) {
    if going { at!.gone = false }
    within(stop)
    soon()
  }

  /// The board stays where it is.
  public func stay() {
    wait += 1
    at = nil
  }

  /// Where the board will be once it has gone back, for it to open there again; nil where it stays.
  public var place: View? { holds ? at!.gone ? at!.to : target(at!) : nil }

  private func later(_ tries: Int = held) {
    wait += 1
    schedule(pause) { [weak self, wait] in
      guard let self, wait == self.wait else { return }
      goBack(tries)
    }
  }

  private func goBack(_ tries: Int) {
    guard let at, !at.gone, !writing() else { return }
    guard holds else { return stay() }
    if pressed() { return tries > 1 ? later(tries - 1) : stay() }
    let to = target(at)
    self.at!.gone = true
    guard !to.isNear(at.to) else { return }
    go(to)
    self.at?.to = goal()
  }

  /// Where the board was, moved the least that shows what is selected and what was written, if it doesn't. With the last
  /// one left blank and gone, where the board is, if that shows the one before.
  private func target(_ at: At) -> View {
    if rect(at.last.id) != nil { return showing(at.last, from: at.from) }
    guard let before = at.before, rect(before.id) != nil else { return showing(nil, from: at.from) }
    return showing(before, from: at.to) == at.to ? at.to : showing(before, from: at.from)
  }

  /// `v`, moved the least that shows what is selected and `written`.
  private func showing(_ written: Written?, from v: View) -> View {
    var v = v
    let area = area(), z = v.zoom
    func show(_ r: Rect) {
      var s = Rect(x: (r.x - v.x) * z, y: (r.y - v.y) * z, w: r.w * z, h: r.h * z)
      // what fills the window and is in sight shows all it can
      if s.w + 32 > area.w, s.x < area.x + area.w, area.x < s.x + s.w { (s.x, s.w) = (area.x + area.w / 2, 0) }
      if s.h + 32 > area.h, s.y < area.y + area.h, area.y < s.y + s.h { (s.y, s.h) = (area.y + area.h / 2, 0) }
      guard s.revealShift(in: area, pad: 0) != Vector() else { return }
      let by = s.revealShift(in: area)
      (v.x, v.y) = (v.x - by.dx / z, v.y - by.dy / z)
    }
    for id in selected().sorted() where id != written?.id { rect(id).map(show) }
    guard let written, var r = rect(written.id) else { return v }
    if let line = written.line, r.h * z + 32 > area.h { (r.y, r.h) = (r.y + line.y, line.h) }
    show(r)
    return v
  }
}
