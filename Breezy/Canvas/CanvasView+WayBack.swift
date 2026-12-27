import AppKit
import BreezyKit

extension CanvasView {
  /// The way back after writing, over this view's scroll view.
  func makeWayBack() -> WayBack {
    let back = WayBack()
    // the Mac's own time for a double-click may be longer
    back.pause = max(back.pause, NSEvent.doubleClickInterval + 0.1)
    back.goal = { [unowned self] in
      let scroll = enclosingScrollView as? BoardScrollView, at = scroll?.panTo ?? showing.origin
      return WayBack.View(x: at.x, y: at.y, zoom: scroll?.zoomTo ?? Double(zoom))
    }
    back.moving = { [unowned self] in (enclosingScrollView as? BoardScrollView)?.panTo != nil }
    back.area = { [unowned self] in
      // the find bar covers the insets
      let v = visibleRect, z = Double(zoom), i = enclosingScrollView?.contentView.contentInsets ?? NSEdgeInsets()
      return Rect(x: i.left, y: i.top, w: v.width * z - i.left - i.right, h: v.height * z - i.top - i.bottom)
    }
    back.rect = { [unowned self] id in
      let b = shown
      return b.card(id).map(drawnRect) ?? b.lane(id).map { Rect(x: $0.x, y: $0.y, w: $0.w, h: Metrics.laneHeader) }
    }
    back.selected = { [unowned self] in selection }
    back.writing = { [unowned self] in writing }
    back.pressed = { [unowned self] in drag != nil || (enclosingScrollView as? BoardScrollView)?.live == true || NSEvent.pressedMouseButtons != 0 }
    back.go = { [unowned self] to in
      guard let scroll = enclosingScrollView as? BoardScrollView else { return }
      let at = back.goal()
      core.flight.note(.decision, "reveal", ["path": .string("way back"), "pan": .array([.number(((at.x - to.x) * to.zoom).rounded()), .number(((at.y - to.y) * to.zoom).rounded())])])
      scroll.springScroll(to: NSPoint(x: to.x, y: to.y))
      // it may lie past the board as it is now
      fitBoard()
    }
    return back
  }
}
