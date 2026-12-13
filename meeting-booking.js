(() => {
  const triggers = document.querySelectorAll("[data-open-booking]");
  if (!triggers.length) return;

  const bookingUrl =
    "https://script.google.com/macros/s/AKfycby-in8pOwIQeDEngbPGvSFX23TbANMaCr6x_t1SvDPUQhfWqEQdUzrjn_y2h0ofCQPdNg/exec";
  const dialog = document.createElement("dialog");
  dialog.className = "contact-dialog";
  dialog.setAttribute("aria-labelledby", "bookingTitle");
  dialog.setAttribute("aria-describedby", "bookingDescription");
  dialog.innerHTML = `
    <div class="contact-dialog-content">
      <button class="contact-dialog-close" type="button" aria-label="Close booking form" data-close-booking>&times;</button>
      <span class="eyebrow">BOOK A MEETING</span>
      <h2 id="bookingTitle">Pick a time that suits you</h2>
      <p class="contact-dialog-description" id="bookingDescription">You'll receive a Google Meet invite by email as soon as your slot is booked.</p>
      <form class="booking-form" id="bookingForm" novalidate>
        <div class="field">
          <label for="bk-name">Your name *</label>
          <input id="bk-name" name="name" type="text" placeholder="Enter your name" autocomplete="name" required />
        </div>
        <div class="field">
          <label for="bk-email">Your email *</label>
          <input id="bk-email" name="email" type="email" placeholder="you@company.com" autocomplete="email" required />
        </div>
        <div class="field">
          <label for="bk-start">Date &amp; time *</label>
          <input id="bk-start" name="start" type="datetime-local" required />
          <small id="bk-tz"></small>
        </div>
        <div class="field">
          <label for="bk-cc">CC participants</label>
          <input id="bk-cc" name="cc" type="text" placeholder="a@company.com, b@company.com" autocomplete="off" />
          <small>Separate multiple email addresses with commas.</small>
        </div>
        <div class="field">
          <label for="bk-provider">Provider</label>
          <select id="bk-provider" name="provider">
            <option>Google Meet</option>
          </select>
        </div>
        <div class="field">
          <label for="bk-purpose">Purpose of the meeting *</label>
          <textarea id="bk-purpose" name="purpose" placeholder="What would you like to discuss?" required></textarea>
        </div>
        <input class="hp" type="text" name="website" tabindex="-1" autocomplete="off" aria-hidden="true" />
        <button class="btn" type="submit" id="bk-submit">Book your slot</button>
        <p class="bk-status" id="bk-status" role="status" aria-live="polite"></p>
      </form>
    </div>
  `;
  document.body.append(dialog);

  const form = dialog.querySelector("#bookingForm");
  const status = dialog.querySelector("#bk-status");
  const submitButton = dialog.querySelector("#bk-submit");
  const startField = dialog.querySelector("#bk-start");
  const emailPattern = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
  let activeTrigger;

  function setStatus(message, type) {
    status.className = `bk-status${type ? ` ${type}` : ""}`;
    status.innerHTML = message;
  }

  function escapeHtml(value) {
    return String(value).replace(/[&<>"']/g, (character) => ({
      "&": "&amp;",
      "<": "&lt;",
      ">": "&gt;",
      '"': "&quot;",
      "'": "&#39;",
    })[character]);
  }

  function openBooking(trigger) {
    activeTrigger = trigger;
    const now = new Date(Date.now() - new Date().getTimezoneOffset() * 60_000);
    startField.min = now.toISOString().slice(0, 16);
    dialog.querySelector("#bk-tz").textContent =
      `Your time zone: ${Intl.DateTimeFormat().resolvedOptions().timeZone}`;
    setStatus("", "");
    dialog.showModal();
    dialog.querySelector("#bk-name").focus();
  }

  triggers.forEach((trigger) => {
    trigger.setAttribute("aria-haspopup", "dialog");
    trigger.addEventListener("click", (event) => {
      event.preventDefault();
      openBooking(trigger);
    });
  });

  dialog.querySelector("[data-close-booking]").addEventListener("click", () => {
    dialog.close();
  });
  dialog.addEventListener("click", (event) => {
    if (event.target === dialog) dialog.close();
  });
  dialog.addEventListener("close", () => {
    if (activeTrigger?.isConnected) activeTrigger.focus();
  });

  form.addEventListener("submit", async (event) => {
    event.preventDefault();
    const values = new FormData(form);
    const name = String(values.get("name") || "").trim();
    const email = String(values.get("email") || "").trim();
    const purpose = String(values.get("purpose") || "").trim();
    const startValue = values.get("start");
    const cc = String(values.get("cc") || "")
      .split(/[,;\s]+/)
      .filter(Boolean);

    if (!name || !email || !startValue || !purpose) {
      setStatus("Please fill in all required fields.", "err");
      return;
    }
    if (!emailPattern.test(email)) {
      setStatus("Please enter a valid email address.", "err");
      return;
    }
    const invalidCc = cc.find((address) => !emailPattern.test(address));
    if (invalidCc) {
      setStatus(`Invalid CC email: ${escapeHtml(invalidCc)}`, "err");
      return;
    }
    const start = new Date(startValue);
    if (!Number.isFinite(start.getTime()) || start < new Date()) {
      setStatus("Please choose a future date and time.", "err");
      return;
    }
    if (bookingUrl.startsWith("PASTE_")) {
      setStatus("Booking isn't connected yet. Please email codecrushhub@gmail.com.", "err");
      return;
    }

    const payload = {
      name,
      email,
      start: start.toISOString(),
      timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone,
      cc,
      provider: values.get("provider"),
      purpose,
      website: values.get("website"),
    };

    submitButton.disabled = true;
    setStatus("Booking your slot…", "");
    try {
      const response = await fetch(bookingUrl, {
        method: "POST",
        headers: { "Content-Type": "text/plain;charset=utf-8" },
        body: JSON.stringify(payload),
      });
      const result = await response.json();
      if (!result.ok) throw new Error(result.error || "Something went wrong.");

      const meetLink =
        typeof result.meetLink === "string" &&
        result.meetLink.startsWith("https://meet.google.com/")
          ? ` <a href="${encodeURI(result.meetLink)}" target="_blank" rel="noopener">Open Meet link</a>`
          : "";
      const emailSent = Array.isArray(result.emailSent) ? result.emailSent : null;
      const emailFailures = Array.isArray(result.emailFailures)
        ? result.emailFailures
        : [];
      let confirmation;
      if (emailSent === null || (!emailSent.length && !emailFailures.length)) {
        confirmation = "✅ Meeting booked successfully. Your Google Calendar event is confirmed.";
      } else if (emailFailures.length) {
        confirmation =
          "✅ Meeting booked. Calendar invitations were requested, but the meeting-details email could not be sent to: " +
          emailFailures.map(escapeHtml).join(", ") +
          ". Please contact CodeCrush Hub to confirm delivery.";
      } else {
        confirmation =
          "✅ Meeting booked. Calendar invitations and meeting details were emailed to all participants.";
      }
      setStatus(confirmation + meetLink, emailFailures.length ? "err" : "ok");
      form.reset();
    } catch (error) {
      setStatus(
        `❌ ${escapeHtml(error.message)} You can also email codecrushhub@gmail.com.`,
        "err",
      );
    } finally {
      submitButton.disabled = false;
    }
  });
})();
