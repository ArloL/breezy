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
    if let l = board.lane(id) { scrollToVisible(doc(Rect(x: l.x, y: l.y, w: l.w, h: Metrics.laneHeader)).insetBy(dx: -16, dy: -16)) }
  }

  /// A card in the middle of the view, ready to type, covering none; nothing during a drag.
  func addCardAtCentre() {
    endEditing()
    model.act(core.view)
    guard !model.inGesture else { return }
    let c = visibleWorldCentre
    let s = shown.cardSpot(near: Double(c.x) - Metrics.cardWidth / 2, Double(c.y) - Metrics.grid) { overlayHeights[$0] ?? height($0) }
    if turned != nil { turn(nil) }
    // `placeCard` takes the middle of its top
    addCard(at: NSPoint(x: s.x + Metrics.cardWidth / 2, y: s.y))
  }

  func addLaneAtCentre() { addLane(at: visibleWorldCentre) }

}
