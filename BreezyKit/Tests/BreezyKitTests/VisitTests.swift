import Testing
@testable import BreezyKit

/// So that a name alone stands for a new card.
extension News: ExpressibleByStringLiteral {
  public init(stringLiteral id: String) { self = .new(id) }
}

/// When a card the other added or changed counts as seen and how long its mark stays, on a clock of the test's own: those
/// of new cards are the cases of web/test/visit.test.ts.
@MainActor struct VisitTests {
  private func only(_ news: News...) -> (News) -> Bool { { news.contains($0) } }
  // not two closures in one `let`: Swift 6.4.4 gives both properties the first
  private func all(_ news: News) -> Bool { true }
  private func none(_ news: News) -> Bool { false }
  private func front(_ id: String, _ text: String = "theirs") -> News { .changed(Look(id: id, side: "text", text: text)) }
  private func back(_ id: String, _ text: String = "theirs") -> News { .changed(Look(id: id, side: "notes", text: text)) }

  /// A visit that began with `news`.
  private func visit(_ news: News...) -> Visit {
    let v = Visit()
    v.now(news, unwatched: true)
    return v
  }

  @Test func aCardIsSeenAfterASecondInViewAndMarkedUntilTheVisitEnds() {
    let v = visit("a", "b")
    #expect(v.look(0, only("a")) == [])
    #expect(v.due == Visit.seen)
    #expect(v.look(Visit.seen - 1, only("a")) == [])
    #expect(v.look(Visit.seen, only("a")) == ["a"])
    #expect(v.marked == ["a", "b"] && v.left == 1 && v.due == nil)
    v.now(["b"], unwatched: false)
    #expect(v.marked == ["a", "b"])
    v.begin()
    v.now(["b"], unwatched: true)
    #expect(v.marked == ["b"])
  }

  @Test func timeOutOfViewOrWithTheBoardMovingDoesNotCount() {
    let v = visit("a")
    _ = v.look(0, all)
    _ = v.look(900, none)
    #expect(v.look(1000, all) == [])
    v.moved()
    #expect(v.look(2100, all) == [])
    #expect(v.look(3099, all) == [])
    #expect(v.look(3100, all) == ["a"])
  }

  @Test func aCardThatComesWhileOneIsThereLosesItsMarkOnceSeenOneThatComesAsTheBoardCatchesUpKeepsIt() {
    let v = visit()
    v.now(["late"], unwatched: true)
    v.now(["late", "live"], unwatched: false)
    #expect(v.marked == ["late", "live"])
    _ = v.look(0, all)
    #expect(Set(v.look(Visit.seen, all)) == ["late", "live"])
    #expect(v.marked == ["late"])
  }

  @Test func aCardThatComesUnwatchedInTheMidstOfAVisitKeepsItsMark() {
    let v = visit()
    v.now(["watched"], unwatched: false)
    v.now(["watched", "missed"], unwatched: true)
    _ = v.look(0, all)
    #expect(Set(v.look(Visit.seen, all)) == ["missed", "watched"])
    #expect(v.marked == ["missed"])
  }

  @Test func selectingACardTakesItsMarkSeenBeforeOrNot() {
    let v = visit("a", "b")
    _ = v.look(0, only("a"))
    _ = v.look(Visit.seen, only("a"))
    #expect(v.select(["a", "b", "c"]) == ["b"])
    #expect(v.marked == [] && v.left == 0)
  }

  /// On the Mac: seen or deleted in another window on the board, or on it by the other.
  @Test func aCardSeenHereIsNotNewAgainAndOneSeenOrDeletedElsewhereGoes() {
    let v = visit("a", "b")
    _ = v.look(0, only("a"))
    _ = v.look(Visit.seen, only("a"))
    v.now(["a", "b"], unwatched: false)
    #expect(v.left == 1 && v.marked == ["a", "b"])
    v.now([], unwatched: false)
    #expect(v.left == 0 && v.marked == ["a"])
  }

  @Test func aSideIsSeenByItselfAndTheBackStaysMarkedUntilTheCardIsTurned() {
    let v = visit(front("a"), back("a"), back("b"))
    #expect(v.left == 2 && v.tags(turned: nil) == ["a": "Changed", "b": "Back changed"])
    _ = v.look(0, only(front("a")))
    #expect(v.look(Visit.seen, only(front("a"))) == [front("a")])
    #expect(v.left == 2)
    // out of view alone counts for the button, whichever side shows
    #expect(v.away { $0 == "b" } == ["a"])
    v.begin()
    v.now([back("a"), back("b")], unwatched: true)
    #expect(v.tags(turned: "b") == ["a": "Back changed", "b": "Changed"])
    _ = v.look(5000, only(back("b")))
    #expect(v.look(5000 + Visit.seen, only(back("b"))) == [back("b")])
    #expect(v.left == 1 && v.tags(turned: "b") == ["a": "Back changed"])
  }

  @Test func theTagNamesTheSideStillUnreadAndWithNoneTheOneSeen() {
    let v = visit(front("a"), back("a"), "b", back("b"))
    #expect(v.tags(turned: nil) == ["a": "Changed", "b": "New"])
    _ = v.look(0, only(front("a"), "b"))
    _ = v.look(Visit.seen, only(front("a"), "b"))
    #expect(v.tags(turned: nil) == ["a": "Back changed", "b": "New"])
    #expect(v.tags(turned: "a") == ["a": "Changed", "b": "New"])
    _ = v.look(5000, only(back("a")))
    _ = v.look(5000 + Visit.seen, only(back("a")))
    #expect(v.tags(turned: nil) == ["a": "Changed", "b": "New"])
  }

  @Test func selectingACardTakesTheMarkOfTheSideThatShowsAlone() {
    let v = visit(front("a"), back("a"))
    #expect(v.select([front("a")]) == [front("a")])
    #expect(v.tags(turned: nil) == ["a": "Back changed"])
  }

  @Test func aSideChangedAgainInTheSameVisitIsNewsAgainAndItsOldTextMarksNothing() {
    let v = visit(front("a", "one"))
    _ = v.look(0, all)
    #expect(v.look(Visit.seen, all) == [front("a", "one")])
    #expect(v.left == 0 && v.marked == [front("a", "one")])
    // the time in view of the text before doesn't count
    v.now([front("a", "two")], unwatched: false) { $0.text != "two" }
    #expect(v.left == 1 && v.marked == [front("a", "two")])
    #expect(v.look(5000, all) == [])
    #expect(v.look(5000 + Visit.seen, all) == [front("a", "two")])
    // watched come, and seen
    #expect(v.marked == [])
  }

  @Test func whatOneWritesOverAChangeSeenTakesItsMark() {
    let v = visit(front("a"))
    _ = v.look(0, all)
    _ = v.look(Visit.seen, all)
    v.now([], unwatched: false) { _ in false }
    #expect(v.marked == [front("a")])
    v.now([], unwatched: false) { _ in true }
    #expect(v.marked == [])
  }

  @Test func aCardMarkedNewSaysSoWhateverChangesAndOneSomeoneHasSaysNoChange() {
    let v = visit("a", "b", front("c"))
    _ = v.look(0, only("a"))
    _ = v.look(Visit.seen, only("a"))
    v.now(["b", front("a"), front("c")], unwatched: false)
    v.held = ["b", "c"]
    #expect(v.left == 3 && v.tags(turned: nil) == ["a": "New", "b": "New"])
  }

  /// Or a new one would turn into a changed one with their next words.
  @Test func nothingIsSeenOfACardSomeoneHasUntilAFullSecondAfterTheyLetGo() {
    let v = visit("a", "b")
    _ = v.look(0, all)
    v.held = ["a"]
    #expect(v.look(Visit.seen, all) == ["b"] && v.due == nil)
    #expect(v.select(["a"]) == [] && v.left == 1 && v.tags(turned: nil) == ["a": "New", "b": "New"])
    v.held = []
    #expect(v.look(5000, all) == [])
    // had and let go of between two looks
    v.held = ["a"]
    v.held = []
    #expect(v.look(5000 + Visit.seen, all) == [])
    #expect(v.look(5000 + 2 * Visit.seen, all) == ["a"])
  }

  @Test func aLookAtACardIsAtTheSideThatShowsButForSpacesAtItsEnd() {
    let c = Card(id: "a", x: 0, y: 0, text: "Front \n", notes: "Back")
    #expect(Look(c, back: false) == Look(id: "a", side: "text", text: "Front"))
    #expect(Look(c, back: true) == Look(id: "a", side: "notes", text: "Back"))
    #expect(Look(Card(id: "a", x: 0, y: 0, text: ""), back: true).text == "")
  }

  @Test func theButtonLeadsToTheNearestCardOutOfViewThenTheNextAndRoundAgain() {
    let v = visit("near", "far", "here"), at = ["near": 100.0, "far": 900, "here": 0]
    func go(_ from: String) -> String? {
      v.next(v.away { ["here", from].contains($0) }, from: Point(x: at[from]!, y: 0)) { Point(x: at[$0]!, y: 0) }
    }
    #expect(v.away { $0 == "here" }.sorted() == ["far", "near"])
    #expect(go("here") == "near")
    #expect(go("near") == "far")
    #expect(go("far") == "near")
    #expect(v.next(["gone"], from: Point(x: 0, y: 0)) { _ in nil } == nil)
  }

  @Test func whatTheButtonLeadsOnFromWasSeenOnceTheBoardStoodStillForAMomentAndKeepsItsMark() {
    let v = visit("a", "b"), pass = Visit.pass
    #expect(!v.rested(0) && v.pass(0) { $0 == "a" } == [])
    _ = v.look(100, only("a"))
    #expect(!v.rested(99 + pass) && v.pass(99 + pass) { $0 == "a" } == [])
    // another came into view since
    v.now(["a", "b", "c"], unwatched: false)
    _ = v.look(99 + pass, only("a", "c"))
    #expect(v.rested(100 + pass) && v.pass(100 + pass) { $0 != "b" } == ["a"])
    #expect(v.marked == ["a", "b", "c"] && v.left == 2)
    v.moved()
    #expect(!v.rested(5000) && v.pass(5000) { _ in true } == [])
  }

  @Test func aTapOnceTheBoardLooksStillIsKeptUntilOneCanHaveSeenWhatIsThere() {
    let v = visit("a", "b"), pass = Visit.pass
    #expect(!v.tap(0, looks: false))
    _ = v.look(100, all)
    #expect(v.due == 100 + Visit.seen && !v.tapped(100 + pass))
    v.moved()
    // one, however many come
    for looks in [true, true, false] { #expect(!v.tap(200, looks: looks)) }
    // the glide's last fraction of a point
    v.moved()
    #expect(v.due == nil && !v.tapped(5000))
    _ = v.look(300, all)
    #expect(v.due == 300 + pass && !v.tapped(299 + pass))
    #expect(v.tapped(300 + pass))
    #expect(!v.tapped(300 + pass) && v.due == 300 + Visit.seen)
    v.moved()
    _ = v.tap(400, looks: true)
    _ = v.look(500, all)
    #expect(v.tap(500 + pass, looks: true))
    #expect(!v.tapped(500 + pass))
    for does in [v.untap, v.begin] {
      v.moved()
      _ = v.tap(600, looks: true)
      does()
      _ = v.look(700, all)
      #expect(!v.tapped(700 + pass))
    }
  }

  /// Or it would lead round and round between two such cards.
  @Test func theButtonLeadsBackToABackNotTurnedToOrACardSomeoneHadOnlyOnceItCanBeSeen() {
    let v = visit(back("a"), "b", "c")
    v.held = ["b"]
    func away(turned: String? = nil) -> [String] { v.away({ _ in false }) { !$0.ofBack || $0.id == turned }.sorted() }
    #expect(away() == ["a", "b", "c"])
    _ = v.look(0, none)
    #expect(v.pass(Visit.pass) { $0 != "c" } == [])
    #expect(v.left == 3 && away() == ["c"])
    #expect(away(turned: "a") == ["a", "c"])
    v.held = []
    #expect(away() == ["b", "c"])
    v.now([back("a", "again"), "b", "c"], unwatched: false)
    #expect(away() == ["a", "b", "c"])
    _ = v.look(5000, none)
    _ = v.pass(5000 + Visit.pass) { _ in true }
    v.begin()
    v.now([back("a", "again")], unwatched: true)
    #expect(away() == ["a"])
  }

  @Test func inViewIsHalfACardOrHalfTheRoomForOneLargerThanThatAndNoneTooFarOutToRead() {
    let area = Rect(x: 0, y: 50, w: 400, h: 400)
    func sees(x: Double = 100, y: Double = 100, h: Double = 80, zoom: Double = 1) -> Bool {
      Visit.inView(Rect(x: x, y: y, w: 200, h: h), in: area, zoom: zoom)
    }
    #expect(sees())
    #expect(sees(y: 10))
    #expect(!sees(y: 9))
    #expect(!sees(x: 301, y: 10))
    #expect(sees(y: 250, h: 2000))
    #expect(!sees(y: 251, h: 2000))
    #expect(sees(zoom: Visit.legible))
    #expect(!sees(zoom: Visit.legible - 0.01))
    // off both ways, whose overlaps are both negative
    #expect(!sees(x: 900, y: 900))
  }

  @Test func aTagIsInViewWithItsMiddleByTheCardsTopRightCornerAndNotUnderTheButton() {
    // the web's phone, 411 wide, at the view a board opens with: over half the card shows, its tag doesn't
    let area = Rect(x: 0, y: 60, w: 411, h: 740)
    let button = Rect(x: 160, y: 690, w: 90, h: 44)
    func card(_ x: Double, _ y: Double = 300) -> Rect { Rect(x: x, y: y, w: 180, h: 72) }
    #expect(Visit.inView(card(286), in: area, zoom: 0.75))
    #expect(!Visit.tagInView(card(286), in: area))
    #expect(Visit.tagInView(card(245), in: area))
    #expect(!Visit.tagInView(card(246), in: area))
    #expect(Visit.tagInView(card(100, 60), in: area))
    #expect(!Visit.tagInView(card(100, 59), in: area))
    #expect(!Visit.tagInView(card(40, 700), in: area, under: button))
    #expect(Visit.tagInView(card(40, 680), in: area, under: button))
    #expect(Visit.tagInView(card(100, 700), in: area, under: button))
  }

  @Test func theButtonLeadsToWhereACardThenCountsAsSeen() {
    let area = Rect(x: 0, y: 60, w: 360, h: 400)
    #expect(Visit.leadTo(w: 240, h: 100, in: area) == Point(x: 60, y: 210))
    #expect(Visit.leadTo(w: 480, h: 900, in: area) == Point(x: -136, y: 76))
    for w in [120.0, 240, 328, 329, 360, 480, 960] {
      for h in [48.0, 368, 369, 400, 2000] {
        let p = Visit.leadTo(w: w, h: h, in: area), r = Rect(x: p.x, y: p.y, w: w, h: h)
        #expect(Visit.inView(r, in: area, zoom: 1) && Visit.tagInView(r, in: area), "\(w) × \(h)")
      }
    }
  }
}
