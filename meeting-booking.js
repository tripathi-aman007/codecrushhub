(() => {
  const triggers = document.querySelectorAll("[data-book-meeting]");
  if (!triggers.length) return;

  const dialog = document.createElement("dialog");
  dialog.className = "meeting-dialog";
  dialog.setAttribute("aria-labelledby", "meeting-dialog-title");
  dialog.innerHTML = `
    <div class="meeting-dialog-content">
      <button class="meeting-dialog-close" type="button" aria-label="Close booking dialog">&times;</button>
      <span class="eyebrow">BOOK A MEETING</span>
      <h2 id="meeting-dialog-title">Choose a time to meet</h2>
      <p class="meeting-dialog-intro">Book a 30-minute Google Meet. Choose any future time; we’ll check for calendar conflicts before confirming.</p>
      <form id="meeting-booking-form">
        <div class="meeting-form-grid">
          <div class="meeting-field">
            <label for="meeting-name">Your name *</label>
            <input id="meeting-name" name="name" type="text" autocomplete="name" maxlength="100" required />
          </div>
          <div class="meeting-field">
            <label for="meeting-email">Your email *</label>
            <input id="meeting-email" name="email" type="email" autocomplete="email" maxlength="254" required />
          </div>
          <div class="meeting-field full">
            <label for="meeting-purpose">Purpose of the meeting *</label>
            <textarea id="meeting-purpose" name="purpose" maxlength="1500" required></textarea>
          </div>
          <div class="meeting-field">
            <label for="meeting-start">Date and time *</label>
            <input id="meeting-start" name="start" type="datetime-local" required />
            <small>Shown in your device’s local time.</small>
          </div>
          <div class="meeting-field">
            <label for="meeting-platform">Platform</label>
            <select id="meeting-platform" name="platform" required>
              <option value="google-meet">Google Meet</option>
            </select>
          </div>
          <div class="meeting-field full">
            <label for="meeting-cc">CC participants (optional)</label>
            <input id="meeting-cc" name="ccParticipants" type="email" multiple maxlength="1000" placeholder="person@example.com, teammate@example.com" />
            <small>Separate participant email addresses with commas.</small>
          </div>
          <div class="meeting-honeypot" aria-hidden="true">
            <label for="meeting-website">Leave this field empty</label>
            <input id="meeting-website" name="website" type="text" tabindex="-1" autocomplete="off" />
          </div>
        </div>
        <p class="meeting-form-note">Calendar invitations will be sent to you, any CC participants, and CodeCrush Hub.</p>
        <button class="btn meeting-form-submit" type="submit">Book Your Slot</button>
      </form>
      <div class="meeting-booking-status" role="status" aria-live="polite" hidden></div>
    </div>
  `;
  document.body.append(dialog);

  const form = dialog.querySelector("#meeting-booking-form");
  const startField = form.elements.start;
  const submitButton = form.querySelector('[type="submit"]');
  const status = dialog.querySelector(".meeting-booking-status");
  let activeTrigger;

  function setMinimumDateTime() {
    const now = new Date();
    now.setMinutes(now.getMinutes() - now.getTimezoneOffset());
    startField.min = now.toISOString().slice(0, 16);
  }

  function clearStatus() {
    status.hidden = true;
    status.className = "meeting-booking-status";
    status.replaceChildren();
  }

  function showStatus(message, state) {
    status.textContent = message;
    status.className = `meeting-booking-status ${state}`;
    status.hidden = false;
  }

  triggers.forEach((trigger) => {
    trigger.addEventListener("click", (event) => {
      event.preventDefault();
      activeTrigger = trigger;
      form.reset();
      clearStatus();
      form.hidden = false;
      submitButton.disabled = false;
      setMinimumDateTime();
      dialog.showModal();
      dialog.querySelector("#meeting-name").focus();
    });
  });

  dialog.querySelector(".meeting-dialog-close").addEventListener("click", () => {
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
    clearStatus();
    submitButton.disabled = true;
    submitButton.textContent = "Booking…";

    const values = new FormData(form);
    const selectedTime = new Date(values.get("start"));
    const ccParticipants = String(values.get("ccParticipants") || "")
      .split(/[;,]/)
      .map((email) => email.trim())
      .filter(Boolean);

    try {
      const response = await fetch("/.netlify/functions/book-meeting", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          name: values.get("name"),
          email: values.get("email"),
          purpose: values.get("purpose"),
          start: selectedTime.toISOString(),
          platform: values.get("platform"),
          ccParticipants,
          website: values.get("website"),
        }),
      });
      const result = await response.json();

      if (!response.ok) {
        showStatus(result.error || "We couldn’t book that time. Please try again.", "error");
        return;
      }

      form.reset();
      form.hidden = true;
      showStatus(
        result.message ||
          "Your Google Meet has been booked. Calendar invitations have been sent.",
        "success",
      );

      if (
        typeof result.meetLink === "string" &&
        result.meetLink.startsWith("https://meet.google.com/")
      ) {
        const link = document.createElement("a");
        link.className = "meeting-booking-link";
        link.href = result.meetLink;
        link.target = "_blank";
        link.rel = "noopener noreferrer";
        link.textContent = "Open your Google Meet";
        status.append(document.createElement("br"), link);
      }
    } catch (error) {
      console.error("Meeting booking request failed:", error);
      showStatus("We couldn’t reach the booking service. Please try again in a moment.", "error");
    } finally {
      submitButton.disabled = false;
      submitButton.textContent = "Book Your Slot";
    }
  });
})();
