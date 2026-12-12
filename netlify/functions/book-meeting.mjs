import { randomUUID } from "node:crypto";

const meetingDurationMinutes = 30;
const emailPattern = /^[^\s@,;]+@[^\s@,;]+\.[^\s@,;]+$/;
const defaultCalendarOwnerEmail = "codecrushhub@gmail.com";

function normalizeOrigin(value) {
  if (!value) return null;

  try {
    return new URL(value).origin;
  } catch {
    return null;
  }
}

function getAllowedOrigins() {
  return [
    ...(process.env.BOOKING_ALLOWED_ORIGINS || "").split(","),
    process.env.URL,
    process.env.DEPLOY_PRIME_URL,
  ]
    .map((origin) => normalizeOrigin(origin?.trim()))
    .filter(Boolean);
}

function jsonResponse(statusCode, body, origin) {
  const headers = {
    "Access-Control-Allow-Headers": "Content-Type",
    "Access-Control-Allow-Methods": "POST, OPTIONS",
    "Access-Control-Max-Age": "86400",
    "Content-Type": "application/json",
    Vary: "Origin",
  };
  if (origin) headers["Access-Control-Allow-Origin"] = origin;

  return {
    statusCode,
    headers,
    body: JSON.stringify(body),
  };
}

function validateBooking(payload) {
  if (!payload || typeof payload !== "object" || Array.isArray(payload)) {
    return { error: "Enter the meeting details and try again." };
  }

  const name = typeof payload.name === "string" ? payload.name.trim() : "";
  const email = typeof payload.email === "string" ? payload.email.trim() : "";
  const purpose =
    typeof payload.purpose === "string" ? payload.purpose.trim() : "";

  if (!name || name.length > 100) {
    return { error: "Enter your name (up to 100 characters)." };
  }
  if (!emailPattern.test(email) || email.length > 254) {
    return { error: "Enter a valid email address." };
  }
  if (!purpose || purpose.length > 1500) {
    return { error: "Describe the meeting purpose (up to 1,500 characters)." };
  }
  if (payload.platform !== "google-meet") {
    return { error: "Google Meet is the only supported meeting platform." };
  }
  if (typeof payload.start !== "string" || !Number.isFinite(Date.parse(payload.start))) {
    return { error: "Choose a valid meeting date and time." };
  }

  const start = new Date(payload.start);
  if (start.getTime() <= Date.now()) {
    return { error: "Choose a future date and time." };
  }
  if (typeof payload.website === "string" && payload.website.trim()) {
    return { error: "The booking request could not be accepted." };
  }

  if (
    payload.ccParticipants !== undefined &&
    !Array.isArray(payload.ccParticipants)
  ) {
    return { error: "Enter CC participants as a list of email addresses." };
  }

  const ccParticipants = (payload.ccParticipants || [])
    .map((participant) =>
      typeof participant === "string" ? participant.trim() : "",
    )
    .filter(Boolean);
  if (
    ccParticipants.length > 10 ||
    ccParticipants.some(
      (participant) =>
        participant.length > 254 || !emailPattern.test(participant),
    )
  ) {
    return { error: "Enter up to 10 valid CC email addresses." };
  }
  if (
    ccParticipants.some(
      (participant) => participant.toLowerCase() === email.toLowerCase(),
    )
  ) {
    return { error: "Your email address is already included as an attendee." };
  }

  return {
    booking: {
      name,
      email,
      purpose,
      start,
      end: new Date(start.getTime() + meetingDurationMinutes * 60_000),
      ccParticipants: [
        ...new Map(
          ccParticipants.map((participant) => [
            participant.toLowerCase(),
            participant,
          ]),
        ).values(),
      ],
    },
  };
}

async function getGoogleAccessToken() {
  const response = await fetch("https://oauth2.googleapis.com/token", {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      client_id: process.env.GOOGLE_CLIENT_ID,
      client_secret: process.env.GOOGLE_CLIENT_SECRET,
      refresh_token: process.env.GOOGLE_REFRESH_TOKEN,
      grant_type: "refresh_token",
    }),
  });
  const result = await response.json().catch(() => ({}));

  if (!response.ok || !result.access_token) {
    console.error("Google OAuth token refresh failed with status", response.status);
    throw new Error("Google Calendar authorization failed.");
  }

  return result.access_token;
}

async function googleApiRequest(url, accessToken, options = {}) {
  const response = await fetch(url, {
    ...options,
    headers: {
      Authorization: `Bearer ${accessToken}`,
      "Content-Type": "application/json",
      ...options.headers,
    },
  });
  const result = await response.json().catch(() => ({}));

  if (!response.ok) {
    console.error("Google Calendar API request failed with status", response.status);
    throw new Error("Google Calendar could not process the booking.");
  }

  return result;
}

function getMeetLink(event) {
  return (
    event.hangoutLink ||
    event.conferenceData?.entryPoints?.find(
      (entryPoint) => entryPoint.entryPointType === "video",
    )?.uri ||
    null
  );
}

function wait(milliseconds) {
  return new Promise((resolve) => setTimeout(resolve, milliseconds));
}

export async function handler(event) {
  const requestOrigin = normalizeOrigin(
    event.headers?.origin || event.headers?.Origin,
  );
  const allowedOrigins = getAllowedOrigins();

  if (!requestOrigin || !allowedOrigins.includes(requestOrigin)) {
    return jsonResponse(403, { error: "This booking request is not allowed." });
  }
  if (event.httpMethod === "OPTIONS") {
    return {
      statusCode: 204,
      headers: {
        "Access-Control-Allow-Headers": "Content-Type",
        "Access-Control-Allow-Methods": "POST, OPTIONS",
        "Access-Control-Allow-Origin": requestOrigin,
        "Access-Control-Max-Age": "86400",
        Vary: "Origin",
      },
      body: "",
    };
  }
  if (event.httpMethod !== "POST") {
    return jsonResponse(
      405,
      { error: "Use POST to create a meeting booking." },
      requestOrigin,
    );
  }

  const missingConfiguration = [
    "GOOGLE_CLIENT_ID",
    "GOOGLE_CLIENT_SECRET",
    "GOOGLE_REFRESH_TOKEN",
  ].filter((key) => !process.env[key]);
  if (missingConfiguration.length) {
    console.error("Missing meeting booking configuration:", missingConfiguration);
    return jsonResponse(
      503,
      { error: "Online booking is being set up. Please contact our team for now." },
      requestOrigin,
    );
  }

  let payload;
  try {
    const body = event.isBase64Encoded
      ? Buffer.from(event.body || "", "base64").toString("utf8")
      : event.body || "";
    if (Buffer.byteLength(body) > 16_384) {
      return jsonResponse(413, { error: "The booking request is too large." }, requestOrigin);
    }
    payload = JSON.parse(body);
  } catch {
    return jsonResponse(400, { error: "Enter the meeting details and try again." }, requestOrigin);
  }

  const validation = validateBooking(payload);
  if (validation.error) {
    return jsonResponse(400, { error: validation.error }, requestOrigin);
  }

  const { booking } = validation;
  const calendarId = process.env.GOOGLE_CALENDAR_ID || "primary";

  try {
    const accessToken = await getGoogleAccessToken();
    const calendarQuery = encodeURIComponent(calendarId);
    const busyResult = await googleApiRequest(
      "https://www.googleapis.com/calendar/v3/freeBusy",
      accessToken,
      {
        method: "POST",
        body: JSON.stringify({
          timeMin: booking.start.toISOString(),
          timeMax: booking.end.toISOString(),
          items: [{ id: calendarId }],
        }),
      },
    );
    const calendarAvailability = busyResult.calendars?.[calendarId];

    if (
      !calendarAvailability ||
      calendarAvailability.errors?.length ||
      !Array.isArray(calendarAvailability.busy)
    ) {
      console.error("Google Calendar FreeBusy returned no usable availability.");
      return jsonResponse(
        502,
        { error: "We couldn’t check the calendar. Please try again shortly." },
        requestOrigin,
      );
    }
    if (calendarAvailability.busy.length) {
      return jsonResponse(
        409,
        { error: "That time is already booked. Please choose another time." },
        requestOrigin,
      );
    }

    const ownerEmail = (
      process.env.GOOGLE_CALENDAR_OWNER_EMAIL || defaultCalendarOwnerEmail
    ).trim();
    const attendeesByEmail = new Map([
      [
        booking.email.toLowerCase(),
        { email: booking.email, displayName: booking.name },
      ],
      ...booking.ccParticipants.map((email) => [
        email.toLowerCase(),
        { email },
      ]),
      ...(
        ownerEmail && emailPattern.test(ownerEmail)
          ? [
              [
                ownerEmail.toLowerCase(),
                { email: ownerEmail, displayName: "CodeCrush Hub" },
              ],
            ]
          : []
      ),
    ]);
    const attendees = [...attendeesByEmail.values()];
    const createdEvent = await googleApiRequest(
      `https://www.googleapis.com/calendar/v3/calendars/${calendarQuery}/events?conferenceDataVersion=1&sendUpdates=all`,
      accessToken,
      {
        method: "POST",
        body: JSON.stringify({
          summary: `Meeting with ${booking.name}`,
          description: booking.purpose,
          start: { dateTime: booking.start.toISOString() },
          end: { dateTime: booking.end.toISOString() },
          attendees,
          conferenceData: {
            createRequest: {
              requestId: randomUUID(),
              conferenceSolutionKey: { type: "hangoutsMeet" },
            },
          },
        }),
      },
    );
    let eventWithConference = createdEvent;
    let meetLink = getMeetLink(eventWithConference);
    for (
      let attempt = 0;
      !meetLink && createdEvent.id && attempt < 5;
      attempt += 1
    ) {
      if (
        eventWithConference.conferenceData?.createRequest?.status?.statusCode ===
        "failure"
      ) {
        break;
      }
      await wait(500);
      try {
        eventWithConference = await googleApiRequest(
          `https://www.googleapis.com/calendar/v3/calendars/${calendarQuery}/events/${encodeURIComponent(
            createdEvent.id,
          )}`,
          accessToken,
        );
      } catch (error) {
        console.error(
          "Could not retrieve the Meet link after creating the event:",
          error,
        );
        break;
      }
      meetLink = getMeetLink(eventWithConference);
    }

    let inviteIncludesMeetLink = false;
    if (meetLink) {
      try {
        await googleApiRequest(
          `https://www.googleapis.com/calendar/v3/calendars/${calendarQuery}/events/${encodeURIComponent(
            createdEvent.id,
          )}?conferenceDataVersion=1&sendUpdates=all`,
          accessToken,
          {
            method: "PATCH",
            body: JSON.stringify({
              description: `${booking.purpose}\n\nJoin Google Meet: ${meetLink}`,
            }),
          },
        );
        inviteIncludesMeetLink = true;
      } catch (error) {
        console.error(
          "Could not add the Meet link to the calendar invitation:",
          error,
        );
      }
    }

    return jsonResponse(
      201,
      {
        message: inviteIncludesMeetLink
          ? "Your Google Meet is booked. Updated calendar invitations with the meeting link were sent to you, your CC participants, and CodeCrush Hub."
          : meetLink
            ? "Your Google Meet is booked. The link is ready below, but Google could not update the calendar invitations with it."
            : "Your time is booked, but Google has not generated the Meet link yet. Please contact CodeCrush Hub before booking again.",
        meetLink,
      },
      requestOrigin,
    );
  } catch (error) {
    console.error("Meeting booking failed:", error);
    return jsonResponse(
      502,
      { error: "We couldn’t complete the booking. Please try again or contact our team." },
      requestOrigin,
    );
  }
}
