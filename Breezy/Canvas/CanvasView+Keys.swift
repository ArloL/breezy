import AppKit
import BreezyKit

extension CanvasView {
  override func keyDown(with event: NSEvent) {
    let mods = event.modifierFlags.intersection([.command, .option, .control, .shift])
    if mods.subtracting(.shift).isEmpty, core.refused != nil {
      let swallowed = core.swallows(code: event.keyCode, at: event.timestamp)
      if core.refused == nil { showPresence() }
      if swallowed { return }
    }
    // by key position, as ⇧0 types "=" on some layouts
    if event.keyCode == 29 && mods == .shift {
      _ = tryToPerform(#selector(BoardWindowController.actualSize(_:)), with: self)
      return
    }
    guard mods.subtracting(.shift).isEmpty else { return super.keyDown(with: event) }
    let chars = CanvasCore.latin(event.charactersIgnoringModifiers ?? "", code: event.keyCode)
    if chars == "l" || chars == "L" {
      let m = convert(window!.mouseLocationOutsideOfEventStream, from: nil)
      return addLane(at: m, pointed: visibleRect.contains(m))
    }
    let dragging = drag != nil
    if !core.key(code: event.keyCode, chars: chars) { super.keyDown(with: event) }
    if dragging, drag == nil { dragCancelled() }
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

  func addLaneAtCentre() { addLane(at: visibleWorldCentre) }

}
