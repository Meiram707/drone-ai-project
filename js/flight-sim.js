(function () {
  const FIELD = { x0: 70, y0: 70, x1: 730, y1: 380 }; // область поля в SVG-координатах
  const METERS_PER_PX = 180 / (FIELD.x1 - FIELD.x0); // поле ~180 м в длину
  const LANE_COUNT = 5;
  const LOITER_MS = 1400; // пауза "на базе" между кругами

  function buildWaypoints() {
    const laneStep = (FIELD.y1 - FIELD.y0) / (LANE_COUNT - 1);
    const points = [];
    for (let i = 0; i < LANE_COUNT; i++) {
      const y = FIELD.y0 + i * laneStep;
      const leftToRight = i % 2 === 0;
      points.push({ x: leftToRight ? FIELD.x0 : FIELD.x1, y });
      points.push({ x: leftToRight ? FIELD.x1 : FIELD.x0, y });
    }
    return points;
  }

  const waypoints = buildWaypoints();
  const segmentCount = waypoints.length - 1;
  const MS_PER_SEGMENT = 1500;
  const TOTAL_FLIGHT_MS = segmentCount * MS_PER_SEGMENT;

  function lerp(a, b, t) {
    return a + (b - a) * t;
  }

  function pointOnPath(progress) {
    // progress: 0..1 по всему маршруту
    const segFloat = progress * segmentCount;
    const segIndex = Math.min(segmentCount - 1, Math.floor(segFloat));
    const segT = segFloat - segIndex;
    const a = waypoints[segIndex];
    const b = waypoints[segIndex + 1];
    return {
      x: lerp(a.x, b.x, segT),
      y: lerp(a.y, b.y, segT),
      angle: Math.atan2(b.y - a.y, b.x - a.x) * (180 / Math.PI),
    };
  }

  function buildPathAttr(points) {
    return points
      .map((p, i) => `${i === 0 ? "M" : "L"} ${p.x} ${p.y}`)
      .join(" ");
  }

  class Sparkline {
    constructor(canvas, color, maxPoints = 40) {
      this.canvas = canvas;
      this.ctx = canvas.getContext("2d");
      this.color = color;
      this.values = [];
      this.maxPoints = maxPoints;
    }
    push(value) {
      this.values.push(value);
      if (this.values.length > this.maxPoints) this.values.shift();
      this.draw();
    }
    draw() {
      const { ctx, canvas, values } = this;
      const w = canvas.width,
        h = canvas.height;
      ctx.clearRect(0, 0, w, h);
      if (values.length < 2) return;
      const min = Math.min(...values),
        max = Math.max(...values);
      const span = Math.max(0.001, max - min);
      ctx.strokeStyle = this.color;
      ctx.lineWidth = 2;
      ctx.beginPath();
      values.forEach((v, i) => {
        const x = (i / (this.maxPoints - 1)) * w;
        const y = h - ((v - min) / span) * (h - 6) - 3;
        i === 0 ? ctx.moveTo(x, y) : ctx.lineTo(x, y);
      });
      ctx.stroke();
    }
  }

  function initFlightSim() {
    const svg = document.getElementById("flight-svg");
    const droneEl = document.getElementById("flight-drone");
    const trailEl = document.getElementById("flight-trail");
    const startBtn = document.getElementById("flight-start-btn");
    const statusEl = document.getElementById("flight-status");
    const altValueEl = document.getElementById("telemetry-altitude");
    const speedValueEl = document.getElementById("telemetry-speed");
    const battValueEl = document.getElementById("telemetry-battery");
    const battFillEl = document.getElementById("battery-fill");
    if (!svg || !droneEl) return; // скрипт подключён не на той странице

    const altChart = new Sparkline(
      document.getElementById("chart-altitude"),
      "#2F5233",
    );
    const speedChart = new Sparkline(
      document.getElementById("chart-speed"),
      "#B98A1C",
    );

    // лёгкий дрейф высоты — имитация естественных колебаний полёта
    function altitudeAt(tMs) {
      return 45 + 4 * Math.sin(tMs / 900);
    }

    let running = false;
    let startTime = null;
    let prevPoint = null;
    let prevTime = null;
    let rafId = null;

    function resetVisual() {
      trailEl.setAttribute("d", "");
      droneEl.setAttribute(
        "transform",
        `translate(${waypoints[0].x}, ${waypoints[0].y}) rotate(0)`,
      );
      battFillEl.style.width = "100%";
      battValueEl.textContent = "100%";
      altValueEl.textContent = "—";
      speedValueEl.textContent = "—";
    }

    function tick(now) {
      if (!running) return;
      if (startTime === null) startTime = now;
      const elapsed = now - startTime;

      if (elapsed >= TOTAL_FLIGHT_MS) {
        // долетел до конца поля — "посадка" и пауза перед новым кругом
        droneEl.setAttribute(
          "transform",
          `translate(${waypoints[waypoints.length - 1].x}, ${waypoints[waypoints.length - 1].y}) rotate(0)`,
        );
        statusEl.textContent = "Посадка на базу, подзарядка...";
        setTimeout(() => {
          if (!running) return;
          startTime = null;
          prevPoint = null;
          prevTime = null;
          resetVisual();
          statusEl.textContent = "Взлёт...";
          rafId = requestAnimationFrame(tick);
        }, LOITER_MS);
        return;
      }

      const progress = elapsed / TOTAL_FLIGHT_MS;
      const point = pointOnPath(progress);

      droneEl.setAttribute(
        "transform",
        `translate(${point.x}, ${point.y}) rotate(${point.angle})`,
      );

      const flownWaypoints = [waypoints[0]];
      const segFloat = progress * segmentCount;
      const segIndex = Math.floor(segFloat);
      for (let i = 1; i <= segIndex; i++) flownWaypoints.push(waypoints[i]);
      flownWaypoints.push(point);
      trailEl.setAttribute("d", buildPathAttr(flownWaypoints));

      const altitude = altitudeAt(elapsed);
      altValueEl.textContent = `${altitude.toFixed(1)} м`;
      altChart.push(altitude);

      if (prevPoint && prevTime !== null) {
        const dxPx = point.x - prevPoint.x;
        const dyPx = point.y - prevPoint.y;
        const distM = Math.sqrt(dxPx * dxPx + dyPx * dyPx) * METERS_PER_PX;
        const dtS = Math.max(0.001, (now - prevTime) / 1000);
        const speed = distM / dtS;
        speedValueEl.textContent = `${speed.toFixed(1)} м/с`;
        speedChart.push(speed);
      }
      prevPoint = point;
      prevTime = now;

      const batteryPct = Math.max(70, 100 - progress * 28);
      battValueEl.textContent = `${batteryPct.toFixed(0)}%`;
      battFillEl.style.width = `${batteryPct}%`;
      battFillEl.style.background =
        batteryPct > 50 ? "#8FD19E" : batteryPct > 25 ? "#E8D08A" : "#C97B63";

      statusEl.textContent = `В полёте · галс ${Math.min(LANE_COUNT, segIndex + 1)} из ${LANE_COUNT}`;

      rafId = requestAnimationFrame(tick);
    }

    startBtn.addEventListener("click", () => {
      if (running) {
        running = false;
        cancelAnimationFrame(rafId);
        startBtn.textContent = "▶ Запустить полёт";
        statusEl.textContent = "Остановлено";
        return;
      }
      running = true;
      startTime = null;
      prevPoint = null;
      prevTime = null;
      startBtn.textContent = "⏸ Остановить";
      statusEl.textContent = "Взлёт...";
      rafId = requestAnimationFrame(tick);
    });

    // статическая отрисовка полного маршрута (бледный пунктир) при загрузке
    document
      .getElementById("flight-path-full")
      .setAttribute("d", buildPathAttr(waypoints));
    resetVisual();
  }

  document.addEventListener("DOMContentLoaded", initFlightSim);
})();
