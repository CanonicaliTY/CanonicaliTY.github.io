(() => {
    const root = document.getElementById("glm");
    if (!root) return;

    const DAY = 24 * 60 * 60 * 1000;
    const TICK_COUNT = 8;
    const dayButtons = Array.from(document.querySelectorAll("[data-day-offset]"));
    const lanes = document.getElementById("glm-lanes");
    const overlap = document.getElementById("glm-overlap");
    const overlapTrack = overlap.closest(".glm-track");
    const friends = Array.from(document.querySelectorAll(".glm-friend"));
    const formatterCache = new Map();
    let selectedDayOffset = 0;
    let renderFrame = 0;

    const formatter = (locale, options) => {
        const key = `${locale}:${JSON.stringify(options)}`;
        if (!formatterCache.has(key)) {
            formatterCache.set(key, new Intl.DateTimeFormat(locale, options));
        }
        return formatterCache.get(key);
    };

    const zonedParts = (instant, timeZone) => {
        const parts = formatter("en-GB", {
            timeZone,
            year: "numeric",
            month: "2-digit",
            day: "2-digit",
            hour: "2-digit",
            minute: "2-digit",
            second: "2-digit",
            hourCycle: "h23",
        }).formatToParts(new Date(instant));
        const values = {};
        parts.forEach((part) => {
            if (part.type !== "literal") values[part.type] = Number(part.value);
        });
        return values;
    };

    const dateKey = (instant, timeZone) => {
        const parts = zonedParts(instant, timeZone);
        return [parts.year, parts.month, parts.day].map((value) => String(value).padStart(2, "0")).join("-");
    };

    const shiftDate = (value, days) => {
        const [year, month, day] = value.split("-").map(Number);
        return new Date(Date.UTC(year, month - 1, day + days)).toISOString().slice(0, 10);
    };

    const localTimeToInstant = (localDate, localTime, timeZone) => {
        const [year, month, day] = localDate.split("-").map(Number);
        const [hour, minute] = localTime.split(":").map(Number);
        const target = Date.UTC(year, month - 1, day, hour, minute, 0);
        let guess = target;

        for (let pass = 0; pass < 5; pass += 1) {
            const actual = zonedParts(guess, timeZone);
            const represented = Date.UTC(
                actual.year,
                actual.month - 1,
                actual.day,
                actual.hour,
                actual.minute,
                actual.second,
            );
            const correction = represented - target;
            if (correction === 0) break;
            guess -= correction;
        }

        return guess;
    };

    const timeOccurrence = (localTime, timeZone, windowStart, windowEnd) => {
        const firstLocalDate = dateKey(windowStart, timeZone);
        const candidates = [];

        for (let offset = -1; offset <= 2; offset += 1) {
            const candidate = localTimeToInstant(shiftDate(firstLocalDate, offset), localTime, timeZone);
            if (candidate >= windowStart && candidate <= windowEnd) candidates.push(candidate);
        }

        if (candidates.length > 0) {
            const middle = windowStart + (windowEnd - windowStart) / 2;
            return candidates.sort((a, b) => Math.abs(a - middle) - Math.abs(b - middle))[0];
        }

        return localTimeToInstant(firstLocalDate, localTime, timeZone);
    };

    const nextOccurrence = (localTime, timeZone, after) => {
        const firstLocalDate = dateKey(after, timeZone);
        const candidates = [];
        for (let offset = 0; offset <= 2; offset += 1) {
            const candidate = localTimeToInstant(shiftDate(firstLocalDate, offset), localTime, timeZone);
            if (candidate > after) candidates.push(candidate);
        }
        return candidates.sort((a, b) => a - b)[0] ?? after + DAY;
    };

    const localTick = (instant, timeZone) =>
        formatter("en-US", {
            timeZone,
            hour: "numeric",
            hour12: true,
        }).format(new Date(instant));

    const localBoundaryTime = (instant, timeZone) =>
        formatter("en-US", {
            timeZone,
            hour: "numeric",
            minute: "2-digit",
            hour12: true,
        }).format(new Date(instant));

    const displayTime = (value) => {
        if (!value) return "";
        const [hour, minute] = value.split(":").map(Number);
        const suffix = hour < 12 ? "AM" : "PM";
        return `${hour % 12 || 12}:${String(minute).padStart(2, "0")} ${suffix}`;
    };

    const rangeFor = (friend, windowStart, windowEnd) => {
        const timeZone = friend.querySelector(".glm-zone").value;
        const startValue = friend.querySelector(".glm-start").value;
        const endValue = friend.querySelector(".glm-end").value;
        const unrestricted = !startValue && !endValue;
        let start = startValue ? timeOccurrence(startValue, timeZone, windowStart, windowEnd) : windowStart;
        let end = endValue ? timeOccurrence(endValue, timeZone, windowStart, windowEnd) : windowEnd;

        if (startValue && endValue && end <= start) {
            end = nextOccurrence(endValue, timeZone, start);
        }

        start = Math.max(start, windowStart);
        end = Math.min(end, windowEnd);

        return {
            start,
            end,
            startValue,
            endValue,
            unrestricted,
            timeZone,
        };
    };

    const setRangePosition = (element, range, windowStart, windowEnd) => {
        const span = windowEnd - windowStart;
        const left = Math.max(0, Math.min(100, ((range.start - windowStart) / span) * 100));
        const right = Math.max(left, Math.min(100, ((range.end - windowStart) / span) * 100));
        const width = right - left;

        element.style.left = `${left}%`;
        element.style.width = `${width}%`;
        element.hidden = width <= 0;
    };

    const boundaryEvents = (ranges, windowStart, windowEnd) => {
        const span = windowEnd - windowStart;
        const tickSpan = span / TICK_COUNT;
        const events = [];

        ranges.forEach((range) => {
            [
                { value: range.startValue, instant: range.start },
                { value: range.endValue, instant: range.end },
            ].forEach((boundary) => {
                if (!boundary.value || boundary.instant <= windowStart || boundary.instant >= windowEnd) return;

                const nearestTick = windowStart + Math.round((boundary.instant - windowStart) / tickSpan) * tickSpan;
                if (Math.abs(boundary.instant - nearestTick) < 60 * 1000) return;
                if (events.some((event) => Math.abs(event.instant - boundary.instant) < 60 * 1000)) return;

                events.push({ instant: boundary.instant });
            });
        });

        const lastPositionAtLevel = [];
        events
            .sort((a, b) => a.instant - b.instant)
            .forEach((event) => {
                event.position = ((event.instant - windowStart) / span) * 100;
                let level = lastPositionAtLevel.findIndex((position) => event.position - position >= 10);
                if (level === -1) level = lastPositionAtLevel.length;
                lastPositionAtLevel[level] = event.position;
                event.level = level;
            });

        return events;
    };

    const makeBoundaryMarkers = (timeZone, events, showLabels = true) => {
        const wrapper = document.createElement("div");
        wrapper.className = "glm-boundary-markers";
        if (!showLabels) wrapper.setAttribute("aria-hidden", "true");

        events.forEach((event) => {
            const marker = document.createElement("span");
            marker.className = "glm-boundary-marker";
            marker.style.left = `${event.position}%`;
            marker.style.setProperty("--marker-level", event.level);
            if (event.position < 5) marker.classList.add("is-near-start");
            if (event.position > 95) marker.classList.add("is-near-end");

            if (showLabels) {
                const label = document.createElement("span");
                label.textContent = localBoundaryTime(event.instant, timeZone);
                marker.appendChild(label);
            }

            wrapper.appendChild(marker);
        });

        return wrapper;
    };

    const makeTicks = (timeZone, windowStart, windowEnd) => {
        const wrapper = document.createElement("div");
        wrapper.className = "glm-ticks";

        for (let index = 0; index < TICK_COUNT; index += 1) {
            const position = (index / TICK_COUNT) * 100;
            const instant = windowStart + ((windowEnd - windowStart) * index) / TICK_COUNT;
            const tick = document.createElement("span");
            tick.className = "glm-tick";
            tick.style.left = `${position}%`;
            tick.textContent = localTick(instant, timeZone);
            wrapper.appendChild(tick);
        }

        return wrapper;
    };

    const makeLane = (friend, range, events, windowStart, windowEnd) => {
        const lane = document.createElement("div");
        lane.className = "glm-lane";
        lane.dataset.color = friend.dataset.color;

        const label = document.createElement("div");
        label.className = "glm-lane-name";
        const swatch = document.createElement("span");
        swatch.className = "glm-swatch";
        swatch.setAttribute("aria-hidden", "true");

        const labelCopy = document.createElement("span");
        const name = document.createElement("strong");
        name.textContent = friend.querySelector(".glm-zone").selectedOptions[0].textContent;
        labelCopy.append(name);
        label.append(swatch, labelCopy);

        const track = document.createElement("div");
        track.className = "glm-track";
        const grid = document.createElement("div");
        grid.className = "glm-grid";
        grid.setAttribute("aria-hidden", "true");
        const band = document.createElement("div");
        band.className = "glm-range";
        band.setAttribute("role", "img");

        if (range.unrestricted) {
            band.classList.add("is-unrestricted");
            band.setAttribute("aria-label", "Available at any time");
        } else {
            if (!range.startValue) band.classList.add("is-open-start");
            if (!range.endValue) band.classList.add("is-open-end");
            band.setAttribute("aria-label", "Available range");
        }

        setRangePosition(band, range, windowStart, windowEnd);
        track.append(grid, makeTicks(range.timeZone, windowStart, windowEnd), band);
        if (events.length > 0) {
            const markerRows = Math.max(...events.map((event) => event.level)) + 1;
            track.classList.add("has-boundary-markers");
            track.style.setProperty("--marker-rows", markerRows);
            track.appendChild(makeBoundaryMarkers(range.timeZone, events));
        }
        lane.append(label, track);
        return lane;
    };

    const conditionText = (start, end) => {
        if (!start && !end) return "Any time";
        if (start && !end) return `From ${displayTime(start)}`;
        if (!start && end) return `Until ${displayTime(end)}`;
        return `${displayTime(start)} - ${displayTime(end)}`;
    };

    const render = () => {
        renderFrame = 0;
        const anchorZone = friends[0].querySelector(".glm-zone").value;
        const selectedDate = shiftDate(dateKey(Date.now(), anchorZone), selectedDayOffset);
        const windowStart = localTimeToInstant(selectedDate, "06:00", anchorZone);
        const windowEnd = windowStart + DAY;
        const ranges = friends.map((friend) => rangeFor(friend, windowStart, windowEnd));
        const events = boundaryEvents(ranges, windowStart, windowEnd);
        const fragment = document.createDocumentFragment();

        friends.forEach((friend, index) => {
            const range = ranges[index];
            friend.querySelector(".glm-zone-title").textContent = friend.querySelector(
                ".glm-zone",
            ).selectedOptions[0].textContent;
            friend.querySelector(".glm-condition").textContent = conditionText(range.startValue, range.endValue);
            fragment.appendChild(makeLane(friend, range, events, windowStart, windowEnd));
        });

        lanes.replaceChildren(fragment);

        const overlapRange = {
            start: Math.max(...ranges.map((range) => range.start)),
            end: Math.min(...ranges.map((range) => range.end)),
        };
        setRangePosition(overlap, overlapRange, windowStart, windowEnd);
        overlapTrack.querySelector(".glm-boundary-markers")?.remove();
        if (events.length > 0) overlapTrack.appendChild(makeBoundaryMarkers(anchorZone, events, false));
    };

    const requestRender = () => {
        if (renderFrame) return;
        renderFrame = requestAnimationFrame(render);
    };

    root.querySelectorAll("input, select").forEach((control) => {
        control.addEventListener("input", requestRender);
        control.addEventListener("change", requestRender);
    });
    dayButtons.forEach((button) => {
        button.addEventListener("click", () => {
            selectedDayOffset = Number(button.dataset.dayOffset);
            dayButtons.forEach((candidate) => {
                const active = candidate === button;
                candidate.classList.toggle("is-active", active);
                candidate.setAttribute("aria-pressed", String(active));
            });
            requestRender();
        });
    });

    render();
})();
