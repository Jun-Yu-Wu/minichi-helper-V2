function createLongPressController({
  onLongPress,
  delayMs = 500,
  thresholdPx = 10,
  setTimer = setTimeout,
  clearTimer = clearTimeout,
}) {
  let activePress = null;
  let swallowClick = false;
  let touchContextPending = false;
  let touchContextTimer = null;

  function clearTouchContextPending() {
    touchContextPending = false;
    if (touchContextTimer !== null) clearTimer(touchContextTimer);
    touchContextTimer = null;
  }

  function clearPress() {
    if (activePress && activePress.timer !== null) clearTimer(activePress.timer);
    activePress = null;
  }

  function completePress(press) {
    if (activePress !== press || press.completed) return;
    press.completed = true;
    swallowClick = true;
    onLongPress();
    if (press.pointerType === "touch") {
      touchContextPending = true;
      if (touchContextTimer !== null) clearTimer(touchContextTimer);
      touchContextTimer = setTimer(clearTouchContextPending, 900);
    }
  }

  function pointerDown(event) {
    if (swallowClick) swallowClick = false;
    clearTouchContextPending();
    clearPress();
    if (event.isPrimary === false || event.button !== 0) return;
    const press = {
      pointerId: event.pointerId,
      pointerType: event.pointerType,
      x: event.clientX,
      y: event.clientY,
      completed: false,
      timer: null,
    };
    press.timer = setTimer(() => completePress(press), delayMs);
    activePress = press;
  }

  function pointerMove(event) {
    if (!activePress || activePress.pointerId !== event.pointerId) return;
    if (Math.hypot(event.clientX - activePress.x, event.clientY - activePress.y) > thresholdPx) {
      clearPress();
    }
  }

  function pointerEnd(event) {
    if (!activePress || activePress.pointerId !== event.pointerId) return;
    clearPress();
  }

  return {
    isActive() {
      return Boolean(activePress);
    },
    pointerDown,
    pointerMove,
    pointerUp: pointerEnd,
    pointerCancel: pointerEnd,
    pointerLeave: pointerEnd,
    cancel: clearPress,
    contextMenu() {
      if (activePress?.pointerType === "touch") {
        if (!activePress.completed) completePress(activePress);
        clearTouchContextPending();
        clearPress();
        return;
      }
      if (activePress) {
        if (!activePress.completed) {
          clearPress();
          swallowClick = true;
          onLongPress();
        } else {
          clearPress();
        }
        return;
      }
      if (touchContextPending) {
        clearTouchContextPending();
        return;
      }
      onLongPress();
    },
    shouldSwallowClick(detail) {
      if (!swallowClick) return false;
      swallowClick = false;
      return detail !== 0;
    },
  };
}

module.exports = { createLongPressController };
