// Spring, inertia and drag behavior follow Motion 15 (MIT, https://motion.dev), so converted components move like their source.
const followers = new Set();
const locks = new Set();
let frame = 0;
let frameTime;
let lastFrame = 0;
const now = () => frameTime ?? performance.now();

function tick() {
  frame = 0;
  lastFrame = frameTime = performance.now();
  for (const follower of [...followers]) if (followers.has(follower)) follower(frameTime);
  frameTime = undefined;
  wake();
}

function wake() {
  if (!frame && followers.size) frame = requestAnimationFrame(tick);
}

function spring({ from, to, velocity = 0, stiffness = 100, damping = 10, mass = 1, restSpeed, restDelta }) {
  const delta = to - from;
  const speed = -velocity / 1000;
  const isSmall = Math.abs(delta) < 5;
  const slowest = restSpeed || (isSmall ? 0.01 : 2);
  const nearest = restDelta || (isSmall ? 0.005 : 0.5);
  const ratio = damping / (2 * Math.sqrt(stiffness * mass));
  const natural = Math.sqrt(stiffness / mass) / 1000;
  const decay = ratio * natural;
  let distance;
  let rate;
  if (ratio < 1) {
    const angular = natural * Math.sqrt(1 - ratio * ratio);
    const a = (speed + decay * delta) / angular;
    distance = t => Math.exp(-decay * t) * (a * Math.sin(angular * t) + delta * Math.cos(angular * t));
    rate = t => Math.exp(-decay * t) * ((decay * a + delta * angular) * Math.sin(angular * t) + (decay * delta - a * angular) * Math.cos(angular * t));
  } else if (ratio === 1) {
    const c = speed + natural * delta;
    distance = t => Math.exp(-natural * t) * (delta + c * t);
    rate = t => Math.exp(-natural * t) * (natural * c * t - speed);
  } else {
    const damped = natural * Math.sqrt(ratio * ratio - 1);
    const [slow, fast] = [decay - damped, decay + damped];
    const limit = damped < 1 ? Infinity : 300 / damped;
    const fall = (value, t) => Math.exp(t > limit ? (decay - value) * limit - decay * t : -value * t);
    const p = (speed + decay * delta) / damped;
    const [s, f] = [(delta + p) / 2, (delta - p) / 2];
    distance = t => s * fall(slow, t) + f * fall(fast, t);
    rate = t => slow * s * fall(slow, t) + fast * f * fall(fast, t);
  }
  return t => {
    const velocityNow = rate(t) * 1000;
    const isDone = Math.abs(velocityNow) <= slowest && Math.abs(distance(t)) <= nearest;
    return { value: isDone ? to : to - distance(t), velocity: velocityNow, isDone };
  };
}

function inertia({ from, velocity, min, max, power = 0.8, timeConstant, bounceStiffness, bounceDamping, restDelta, restSpeed }) {
  if (!from) return () => ({ value: 0, isDone: true });
  const amplitude = power * velocity;
  const glide = t => {
    const left = amplitude * Math.exp(-t / timeConstant);
    return Math.abs(left) <= restDelta ? { value: from + amplitude, isDone: true } : { value: t ? from + amplitude - left : from, isDone: false };
  };
  let bounce;
  let start = Infinity;
  const sample = t => t >= start ? bounce(t - start) : glide(t);
  const check = (value, t) => {
    if (bounce || !(value < min || value > max)) return;
    const to = min === undefined ? max : max === undefined ? min : Math.abs(min - value) < Math.abs(max - value) ? min : max;
    start = t;
    bounce = spring({ from: value, to, velocity: amplitude * Math.exp(-t / timeConstant) / timeConstant * 1000,
      stiffness: bounceStiffness, damping: bounceDamping, restDelta, restSpeed });
  };
  let end = 0;
  check(from, 0);
  for (; end < 20000; end += 50) {
    if (!bounce) check(glide(end).value, end);
    if (sample(end).isDone) break;
  }
  return t => ({ ...sample(t), isDone: t >= end });
}

function run(generator, onValue, startTime = now()) {
  let isStarted = false;
  const follower = time => {
    if (!isStarted && time - startTime > 40) startTime = time;
    isStarted = true;
    const { value, isDone } = generator(Math.max(0, Math.round(time - startTime)));
    if (isDone) stop();
    onValue(value, time);
  };
  const stop = () => followers.delete(follower);
  followers.add(follower);
  wake();
  return { stop, settle: () => { if (followers.has(follower)) onValue(generator(Math.max(0, Math.round(now() - startTime))).value); stop(); } };
}

function follow(options, initial, onValue) {
  let current = initial;
  let target = initial;
  let next;
  let generator;
  let startTime;
  let isStarted;
  const follower = time => {
    if (!isStarted && time - startTime > 40) startTime = time;
    isStarted = true;
    const state = generator(Math.max(0, Math.round(time - startTime)));
    current = state.value;
    if (next !== undefined) {
      target = next;
      next = undefined;
      generator = spring({ ...options, from: current, to: target, velocity: state.velocity });
      startTime = time;
    } else if (state.isDone) followers.delete(follower);
    onValue(current);
  };
  return {
    set(value) {
      if (followers.has(follower)) next = value;
      else if (value !== current) {
        target = value;
        generator = spring({ ...options, from: current, to: target });
        startTime = now();
        isStarted = false;
        followers.add(follower);
        wake();
      }
    },
    stop: () => followers.delete(follower)
  };
}

const operations = {
  "+": (a, b) => a + b, "-": (a, b) => a - b, "*": (a, b) => a * b, "/": (a, b) => a / b, min: Math.min, max: Math.max, abs: Math.abs
};
const evaluate = (node, inputs) => Array.isArray(node) ? operations[node[0]](...node.slice(1).map(item => evaluate(item, inputs)))
  : typeof node === "string" ? inputs[node] : node;

function velocityOf(history) {
  const last = history.at(-1);
  if (history.length < 2) return { x: 0, y: 0 };
  let index = history.length - 1;
  while (index > 0 && last.time - history[index].time <= 100) index--;
  if (index === 0 && history.length > 2 && last.time - history[0].time > 200) index = 1;
  const seconds = (last.time - history[index].time) / 1000;
  return seconds ? { x: (last.x - history[index].x) / seconds, y: (last.y - history[index].y) / seconds } : { x: 0, y: 0 };
}

function attachDrag(element, container, options, valueOf, move, notify) {
  const axes = options.axis ? [options.axis] : ["x", "y"];
  const sides = { x: ["left", "right"], y: ["top", "bottom"] };
  const running = {};
  let limits = {};
  let session = null;
  const elasticity = side => typeof options.elastic === "number" ? options.elastic : options.elastic[side] ?? 0;

  function measure() {
    if (!container) {
      for (const axis of axes) limits[axis] = { min: options.constraints?.[sides[axis][0]], max: options.constraints?.[sides[axis][1]] };
      return;
    }
    const { transform } = element.style;
    element.style.transform = "none";
    const own = element.getBoundingClientRect();
    element.style.transform = transform;
    const outer = container.getBoundingClientRect();
    limits = {};
    for (const axis of axes) {
      const [start, end] = sides[axis];
      const range = [outer[start] - own[start], outer[end] - own[end]];
      const isSmaller = outer[end] - outer[start] < own[end] - own[start];
      const [min, max] = isSmaller ? range.reverse() : range;
      limits[axis] = { min, max };
    }
  }

  function resize() {
    if (!container) return;
    axes.forEach(axis => running[axis]?.stop());
    const before = limits;
    measure();
    for (const axis of axes) {
      const position = valueOf(axis);
      if (!position || !before[axis]) continue;
      const { min, max } = before[axis];
      const progress = max > min ? Math.min(1, Math.max(0, (position - min) / (max - min))) : 0.5;
      move(axis, limits[axis].min + (limits[axis].max - limits[axis].min) * progress);
    }
  }

  function release(velocity) {
    for (const axis of axes) {
      const bounds = options.snap === true || options.snap === axis ? { min: 0, max: 0 } : limits[axis];
      const isElastic = Boolean(options.elastic);
      running[axis] = run(inertia({
        bounceStiffness: isElastic ? 200 : 1000000, bounceDamping: isElastic ? 40 : 10000000, timeConstant: 750, restDelta: 1, restSpeed: 10,
        ...options.transition, ...bounds, from: valueOf(axis), velocity: options.momentum ? velocity[axis] : 0
      }), value => move(axis, value));
    }
  }

  function update() {
    followers.delete(update);
    const { point, origin, history } = session;
    session.isPending = false;
    const offset = { x: point.x - history[0].x, y: point.y - history[0].y };
    if (!session.isDragging && Math.hypot(offset.x, offset.y) < 3) return;
    history.push({ ...point, time: now() });
    if (!session.isDragging) {
      session.isDragging = true;
      if (axes.some(axis => locks.has(axis))) session.isBlocked = true;
      else {
        axes.forEach(axis => locks.add(axis));
        if (!container || !limits[axes[0]]) measure();
        for (const axis of axes) origin[axis] = valueOf(axis);
        notify("start");
      }
    }
    if (session.isBlocked) return;
    for (const axis of axes) {
      const { min, max } = limits[axis];
      const [start, end] = sides[axis];
      let value = origin[axis] + offset[axis];
      if (value < min) value = min + (value - min) * elasticity(start);
      else if (value > max) value = max + (value - max) * elasticity(end);
      move(axis, value);
    }
  }

  function onMove(event) {
    if (event.pointerId !== session.pointerId) return;
    session.point = { x: event.pageX, y: event.pageY };
    session.isPending = true;
    followers.add(update);
    wake();
  }

  function finish() {
    if (!session) return;
    followers.delete(update);
    window.removeEventListener("pointermove", onMove, true);
    window.removeEventListener("pointerup", onUp, true);
    window.removeEventListener("pointercancel", onUp, true);
    if (session.isDragging && !session.isBlocked) axes.forEach(axis => locks.delete(axis));
    session = null;
  }

  function onUp(event) {
    if (event.pointerId !== session.pointerId) return;
    if (session.isPending) update();
    const { isDragging, isBlocked, history } = session;
    finish();
    if (isDragging && !isBlocked) {
      release(velocityOf(history));
      notify("end");
    } else if (!isBlocked && (options.snap || options.constraints || container)) {
      if (!limits[axes[0]]) measure();
      release({ x: 0, y: 0 });
    }
  }

  function onDown(event) {
    const isPrimary = event.pointerType === "mouse" ? event.button <= 0 : event.isPrimary;
    const isField = event.target !== element && (event.target.isContentEditable || /^(?:input|select|textarea)$/i.test(event.target.tagName));
    if (!isPrimary || isField) return;
    finish();
    axes.forEach(axis => running[axis]?.settle());
    session = { pointerId: event.pointerId, origin: {},
      // Motion for Vue stamps the press with the last animated frame, which changes the release velocity.
      history: [{ x: event.pageX, y: event.pageY, time: options.isFrameTimed ? lastFrame : now() }] };
    window.addEventListener("pointermove", onMove, true);
    window.addEventListener("pointerup", onUp, true);
    window.addEventListener("pointercancel", onUp, true);
  }

  element.addEventListener("pointerdown", onDown);
  window.addEventListener("resize", resize);
  const pending = new Set([element, container]);
  const observer = container && new ResizeObserver(entries => entries.forEach(({ target }) => pending.delete(target) || resize()));
  if (observer) for (const target of [element, container]) observer.observe(target);
  if (container) measure();
  return () => {
    finish();
    axes.forEach(axis => running[axis]?.stop());
    element.removeEventListener("pointerdown", onDown);
    window.removeEventListener("resize", resize);
    observer?.disconnect();
  };
}

export function attach(element, configuration, container, component, events) {
  if (!element) return { dispose() {} };
  const { values, style, pointer, drag } = JSON.parse(configuration);
  const latest = Object.fromEntries(Object.entries(values).map(([name, { initial }]) => [name, initial]));
  const cleanup = [];
  const read = name => style[name] === undefined ? undefined : latest[style[name]];
  if (drag) for (const axis of ["x", "y"]) latest[style[axis] ??= ":" + axis] ??= 0;

  function render() {
    const parts = [];
    for (const axis of ["x", "y"]) if (read(axis)) parts.push(`translate${axis.toUpperCase()}(${read(axis)}px)`);
    if ((read("scale") ?? 1) !== 1) parts.push(`scale(${read("scale")})`);
    if (read("rotate")) parts.push(`rotate(${read("rotate")}deg)`);
    element.style.transform = parts.join(" ") || "none";
    if (read("opacity") !== undefined) element.style.opacity = read("opacity");
  }

  const targets = {};
  function set(name, value) {
    latest[name] = value;
    targets[name]?.forEach(item => item.set(value));
    if (Object.values(style).includes(name)) render();
  }
  for (const [name, { source, initial, options }] of Object.entries(values)) {
    if (!source) continue;
    const follower = follow({ restDelta: 0.001, restSpeed: 0.01, ...options }, initial, value => set(name, value));
    (targets[source] ??= []).push(follower);
    cleanup.push(follower.stop);
  }
  for (const [type, assignments] of Object.entries(pointer ?? {})) {
    const listener = event => {
      const { left, top, width, height } = element.getBoundingClientRect();
      const inputs = { clientX: event.clientX, clientY: event.clientY, left, top, width, height };
      for (const [name, expression] of assignments) set(name, evaluate(expression, inputs));
    };
    element.addEventListener(type, listener);
    cleanup.push(() => element.removeEventListener(type, listener));
  }
  if (drag) {
    const calls = JSON.parse(events ?? "{}");
    cleanup.push(attachDrag(element, container, drag, read, (axis, value) => set(style[axis], value),
      phase => { if (phase in calls) component.invokeMethodAsync("__NotifyDrag", calls[phase]); }));
  }
  render();
  return { dispose: () => cleanup.splice(0).forEach(action => action()) };
}

export function animate(target, keyframes, timing, isMotionReducible) {
  if (!target || (isMotionReducible && matchMedia("(prefers-reduced-motion: reduce)").matches)) return;
  const options = JSON.parse(timing);
  if (options.iterations === null) options.iterations = Infinity;
  target.animate(JSON.parse(keyframes), options);
}
