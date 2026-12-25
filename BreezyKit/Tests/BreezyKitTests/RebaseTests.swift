import Foundation
import Testing
@testable import BreezyKit

@Test func rebaseTakesMyChangesOntoTheirs() {
  let base = board([card("a", 0, 0, "x")])
  var mine = base
  mine.setColor(["a"], 3)
  var theirs = base
  theirs.setText("a", "y")
  let r = Board.rebase(base: base, mine: mine, theirs: theirs)
  #expect(r.card("a")!.color == 3 && r.card("a")!.text == "y")
}

@Test func rebaseLetsTheirsWinAFieldBothChanged() {
  let base = board([card("a", 0, 0)])
  var mine = base
  mine.setColor(["a"], 3)
  var theirs = base
  theirs.setColor(["a"], 4)
  #expect(Board.rebase(base: base, mine: mine, theirs: theirs).card("a")!.color == 4)
}

@Test func rebaseRemovesWhatIRemovedUnlessTheyChangedIt() {
  let base = board([card("a", 0, 0), card("b", 0, 0)], [lane("l", 0, 0)])
  var theirs = base
  theirs.setText("b", "kept")
  let r = Board.rebase(base: base, mine: Board(), theirs: theirs)
  #expect(r.cards.map(\.id) == ["b"])
  #expect(r.lanes.isEmpty)
}

@Test func rebaseKeepsWhatTheyAddedAndTheOrderIChose() {
  let base = board([card("a", 0, 0), card("b", 0, 0)])
  let mine = board([card("b", 0, 0), card("a", 0, 0)])
  var theirs = base
  theirs.cards.append(card("c", 0, 0))
  #expect(Board.rebase(base: base, mine: mine, theirs: theirs).cards.map(\.id) == ["b", "a", "c"])
}

@Test func rebaseTakesMyLanesPlaceAndSizeEachWhereTheyLeftItAlone() {
  let base = board([], [lane("l", 0, 0, 480, 720)])
  func rebased(_ mine: Lane, _ theirs: Lane) -> [Double] {
    let l = Board.rebase(base: base, mine: board([], [mine]), theirs: board([], [theirs])).lane("l")!
    return [l.x, l.y, l.w, l.h]
  }
  #expect(rebased(lane("l", 96, 24, 480, 720), lane("l", 0, 0, 528, 768)) == [96, 24, 528, 768])
  #expect(rebased(lane("l", 0, 0, 528, 768), lane("l", 48, 24, 480, 720)) == [48, 24, 528, 768])
  #expect(rebased(lane("l", 96, 24, 576, 768), lane("l", 48, 0, 528, 720)) == [48, 0, 528, 720])
}

@Test func rebaseBringsBackWhatIAdded() {
  let base = board([card("a", 0, 0)])
  let mine = board([card("a", 0, 0), card("n", 0, 96)])
  #expect(Board.rebase(base: base, mine: mine, theirs: base).cards.map(\.id) == ["a", "n"])
}

struct StepBackCases: Decodable {
  struct Undo: Decodable { var name: String, after: [Double], before: [Double], pushed: Double, want: [Double] }
  /// `live`: the tops of others' unfinished cards, as the live layer has them.
  struct Keep: Decodable { var name: String, was: [String: [Double]], now: [String: [Double]], live: [String: Double]?, open: String, want: Double }
  /// A step that changed the lane's width, `w`, and its cards' places with it.
  struct Resized: Decodable { var w: Double, cards: [String: [Double]] }
  struct Resize: Decodable { var name: String, from: Resized, to: Resized, now: Resized, want: [String: [Double]] }
  /// A step that made card `n`; `text` is what it says now, if not what it said then.
  struct Made: Decodable { var name: String, was: [String: [Double]], now: [String: [Double]], text: String?, gone: Bool }
  var lane: [Double], undo: [Undo], resize: [Resize], made: [Made], keep: [Keep]
}

/// rebase.test.ts plays the same.
@Test func anUndoOrACardBeingWrittenKeepsItsPlaceBesideAnotherDevicesChanges() throws {
  let cases = try JSONDecoder().decode(StepBackCases.self, from: fixture("step-back.json"))
  let l = cases.lane, lanes = [lane("l", l[0], l[1], l[2], l[3])]
  for c in cases.undo {
    let at = { (p: [Double]) in board([card("a", p[0], p[1])], lanes) }
    let a = Board.stepBack(from: at(c.after), to: at(c.before), now: at([c.after[0], c.after[1] + c.pushed])).card("a")!
    #expect([a.x, a.y] == c.want, "\(c.name)")
  }
  for c in cases.resize {
    let of = { (r: StepBackCases.Resized) in board(r.cards.sorted { $0.key < $1.key }.map { card($0.key, $0.value[0], $0.value[1]) }, [lane("l", 0, 0, r.w, 720)]) }
    let b = Board.stepBack(from: of(c.from), to: of(c.to), now: of(c.now))
    #expect(Dictionary(uniqueKeysWithValues: b.cards.map { ($0.id, [$0.x, $0.y]) }) == c.want, "\(c.name)")
    #expect(b.lanes[0].w == c.to.w, "\(c.name)")
  }
  for c in cases.made {
    let of = { (cards: [String: [Double]], text: String) in
      board(cards.sorted { $0.key < $1.key }.map { card($0.key, $0.value[0], $0.value[1], $0.key == "n" ? text : "t") }, lanes + [lane("m", 816, l[1], l[2], l[3])])
    }
    let n = Board.stepBack(from: of(c.was, "t"), to: of(c.was.filter { $0.key != "n" }, "t"), now: of(c.now, c.text ?? "t")).card("n")
    #expect(n.map { [$0.x, $0.y] } == (c.gone ? nil : c.now["n"]), "\(c.name)")
    #expect(n?.text == (c.gone ? nil : c.text ?? "t"), "\(c.name)")
  }
  for c in cases.keep {
    let of = { (cards: [String: [Double]]) in board(cards.sorted { $0.key < $1.key }.map { card($0.key, $0.value[0], $0.value[1]) }, lanes) }
    var b = of(c.now)
    b.keepPlace(of: c.open, raw: of(c.now), was: of(c.was), live: c.live ?? [:])
    #expect(b.card(c.open)!.y == c.want, "\(c.name)")
  }
}
