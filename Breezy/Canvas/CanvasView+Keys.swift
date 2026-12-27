import AppKit
import BreezyKit

extension CanvasView {
  override func keyDown(with event: NSEvent) {
    let mods = event.modifierFlags.intersection([.command, .option, .control, .shift])
    // ⌥ types too: @ on a German keyboard
    let plain = mods.subtracting([.shift, .option]).isEmpty
    if plain, core.refused != nil {
      let swallowed = core.swallows(code: event.keyCode, at: event.timestamp)
      if core.refused == nil { showPresence() }
      if swallowed { return }
    }
    // by key position, as ⇧0 types "=" on some layouts
    if event.keyCode == 29 && mods == .shift {
      _ = tryToPerform(#selector(BoardWindowController.actualSize(_:)), with: self)
      return
    }
    guard plain else { return super.keyDown(with: event) }
    if !mods.contains(.option) {
      let chars = CanvasCore.latin(event.charactersIgnoringModifiers ?? "", code: event.keyCode)
      if chars == "l" || chars == "L" {
        if selection.isEmpty, core.lost == nil {
          let m = convert(window!.mouseLocationOutsideOfEventStream, from: nil)
          return addLane(at: m, pointed: visibleRect.contains(m))
        }
        if (core.selectedCard ?? core.lost) == nil { return }
      }
      if let way = Self.arrows[event.keyCode] { return step(way, extend: mods.contains(.shift)) }
      // Home and End, as in the list of boards
      if [115, 119].contains(event.keyCode), mods.isEmpty, drag == nil { return scroll(toEnd: event.keyCode == 119) }
      if event.keyCode == 48 { return window!.tab(from: self, event) }
      if [36, 76].contains(event.keyCode), mods.isEmpty, canWrite { return write(at: event.timestamp) }
      let dragging = drag != nil
      if core.key(code: event.keyCode, chars: chars) {
        if dragging, drag == nil { dragCancelled() }
        return
      }
    }
    // ⌥Space, a space that breaks no line, opens no card, as Space doesn't
    guard event.keyCode != 49, CanvasCore.types(event.characters ?? ""), (core.selectedCard ?? core.lost) != nil else { return super.keyDown(with: event) }
    guard let id = core.opens(at: event.timestamp) else { return showPresence() }
    beginEdit(id)
    // the event, not its characters: ´ then e is é, and an input method gets all it needs
    editing?.view.keyDown(with: event)
  }

  private static let arrows: [UInt16: Way] = [126: .up, 125: .down, 123: .left, 124: .right]

  private var view: Rect {
    let v = visibleRect
    return Rect(x: v.minX, y: v.minY, w: v.width, h: v.height)
  }

  /// An arrow: to the next card or lane that way, into sight.
  private func step(_ way: Way, extend: Bool) {
    guard let id = core.step(way, extend: extend, in: view) else { return }
    show(id)
    say(id)
  }

  /// To where what is on the board starts, or ends; the selection stays.
  private func scroll(toEnd: Bool) {
    let b = shown, rects = b.cards.map(drawnRect) + b.lanes.map(\.rect)
    guard !rects.isEmpty else { return }
    follow("key") { area, z in
      let pad = 16.0
      guard toEnd else {
        return Vector(dx: area.x + pad - rects.map(\.x).min()! * z, dy: area.y + pad - rects.map(\.y).min()! * z)
      }
      return Vector(dx: area.x + area.w - pad - rects.map { $0.x + $0.w }.max()! * z, dy: area.y + area.h - pad - rects.map { $0.y + $0.h }.max()! * z)
    }
  }

  /// Tab and ⇧Tab bring the keyboard here, and something is selected to begin from.
  override func becomeFirstResponder() -> Bool {
    if window.map({ $0.keyViewSelectionDirection != .directSelection }) == true, let id = core.enter(in: view) { show(id) }
    return super.becomeFirstResponder()
  }

  /// Pans the least to show card or lane `id`, a lane by its title.
  private func show(_ id: String) {
    follow("key") { area, z in
      let b = shown
      guard let r = b.card(id).map(drawnRect) ?? b.lane(id).map({ Rect(x: $0.x, y: $0.y, w: $0.w, h: Metrics.laneHeader) }) else { return Vector() }
      return Rect(x: r.x * z, y: r.y * z, w: r.w * z, h: r.h * z).revealShift(in: area)
    }
  }

  /// Tells VoiceOver what an arrow reached.
  private func say(_ id: String) {
    guard let title = board.card(id).map({ String($0.text.prefix { $0 != "\n" }) }) ?? board.lane(id).map({ "Lane " + $0.title }) else { return }
    NSAccessibility.post(element: NSApp as Any, notification: .announcementRequested, userInfo: [.announcement: title, .priority: NSAccessibilityPriorityLevel.high.rawValue])
  }

  /// The lane selected, when it is all that is.
  var selectedLane: String? { drag == nil && selection.count == 1 ? selection.first.flatMap(board.lane)?.id : nil }

  /// Whether Return, or Edit in the menu, has something to write in.
  var canWrite: Bool { !writing && (core.selectedCard ?? core.lost ?? selectedLane) != nil }

  /// Writes in the card selected, or a lane's name.
  func write(at t: Double = ProcessInfo.processInfo.systemUptime) {
    if let id = selectedLane { return beginRename(id) }
    guard let id = core.opens(at: t) else { return showPresence() }
    beginEdit(id)
  }

  /// Moves the card selected, into sight; a key held down is one step.
  func move(_ way: Way) {
    guard core.move(way, again: NSApp.currentEvent.map { $0.type == .keyDown && $0.isARepeat } == true) else { return }
    core.selectedCard.map(show)
  }

  @objc func delete(_ sender: Any?) { deleteSelection() }

  override func selectAll(_ sender: Any?) { selection = Set(board.cards.map(\.id)) }

  func deleteSelection() { core.deleteSelection() }

  func setColor(_ color: Int) { core.setColor(color) }

  /// A lane right of the last one made, else of the others, else near `p`; with the pointer there, the last one counts only while seen, its name ready to type; nothing during a drag.
  func addLane(at p: NSPoint, pointed: Bool = false) {
    endEditing()
    model.act(core.view)
    guard !model.inGesture else { return }
    model.begin()
    var id = ""
    let v = visibleRect, view = pointed ? Rect(x: v.minX, y: v.minY, w: v.width, h: v.height) : nil
    let s = shown.laneSpot(near: Double(p.x) - Metrics.laneWidth / 2, Double(p.y) - Metrics.laneHeight / 2, after: madeLanes, in: view,
                           heightOf: { overlayHeights[$0] ?? height($0) })
    model.update { id = $0.addLane(x: s.x, y: s.y) }
    madeLanes.append(id)
    selection = [id]
    beginRename(id)
    if let l = board.lane(id) { _ = wayBack.within { scrollToVisible(doc(Rect(x: l.x, y: l.y, w: l.w, h: Metrics.laneHeader)).insetBy(dx: -16, dy: -16)) } }
  }

  /// A card ready to type, right below the one written in or selected, or at the end of the lane named or selected, else
  /// near the middle of the view, covering none; nothing during a drag.
  func addCard() {
    let v = visibleRect, place = core.nextPlace(writing: editing?.id ?? renaming?.id, in: Rect(x: v.minX, y: v.minY, w: v.width, h: v.height))
    endEditing()
    model.act(core.view)
    guard !model.inGesture else { return }
    let c = visibleWorldCentre
    if turned != nil { turn(nil) }
    edit(newCard: core.placeCard(below: place, near: Point(x: Double(c.x), y: Double(c.y))) { overlayHeights[$0] ?? height($0) })
  }

  func addLaneAtCentre() { addLane(at: visibleWorldCentre) }

}

extension NSWindow {
  /// Tab or, with ⇧, back: to the next of the window's views, which neither the board nor its list goes to by itself.
  func tab(from view: NSView, _ event: NSEvent) {
    if event.modifierFlags.contains(.shift) { selectKeyView(preceding: view) } else { selectKeyView(following: view) }
  }
}
