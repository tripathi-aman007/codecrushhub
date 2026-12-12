import assert from "node:assert/strict";
import test from "node:test";
import { handler } from "../netlify/functions/book-meeting.mjs";

const environmentKeys = [
  "BOOKING_ALLOWED_ORIGINS",
  "GOOGLE_CLIENT_ID",
  "GOOGLE_CLIENT_SECRET",
  "GOOGLE_REFRESH_TOKEN",
  "GOOGLE_CALENDAR_ID",
  "GOOGLE_CALENDAR_OWNER_EMAIL",
  "URL",
  "DEPLOY_PRIME_URL",
];

function configureEnvironment() {
  for (const key of environmentKeys) delete process.env[key];
  process.env.BOOKING_ALLOWED_ORIGINS = "https://booking.example";
  process.env.GOOGLE_CLIENT_ID = "client-id";
  process.env.GOOGLE_CLIENT_SECRET = "client-secret";
  process.env.GOOGLE_REFRESH_TOKEN = "refresh-token";
}

function restoreEnvironment(previousValues) {
  for (const key of environmentKeys) {
    if (previousValues[key] === undefined) delete process.env[key];
    else process.env[key] = previousValues[key];
  }
}

function makeEvent(body, method = "POST") {
  return {
    httpMethod: method,
    headers: { origin: "https://booking.example" },
    body: JSON.stringify(body),
  };
}

function mockResponse(body, status = 200) {
  return {
    ok: status >= 200 && status < 300,
    status,
    json: async () => body,
  };
}

function validBooking(overrides = {}) {
  return {
    name: "Avery Smith",
    email: "avery@example.com",
    purpose: "Discuss a Zoho implementation",
    start: new Date(Date.now() + 60 * 60 * 1000).toISOString(),
    platform: "google-meet",
    ccParticipants: ["teammate@example.com"],
    ...overrides,
  };
}

test("creates a 30-minute Google Meet event and invites the attendee and CC participants", async () => {
  const previousValues = Object.fromEntries(
    environmentKeys.map((key) => [key, process.env[key]]),
  );
  const originalFetch = globalThis.fetch;
  const calls = [];
  configureEnvironment();

  globalThis.fetch = async (url, options) => {
    calls.push({ url: String(url), options });
    if (String(url) === "https://oauth2.googleapis.com/token") {
      return mockResponse({ access_token: "access-token" });
    }
    if (String(url) === "https://www.googleapis.com/calendar/v3/freeBusy") {
      return mockResponse({ calendars: { primary: { busy: [] } } });
    }
    if (String(url).includes("/events?")) {
      return mockResponse({
        id: "created-event",
        conferenceData: { createRequest: { status: { statusCode: "pending" } } },
      });
    }
    if (
      String(url).includes("/events/created-event") &&
      options.method !== "PATCH"
    ) {
      return mockResponse({
        id: "created-event",
        hangoutLink: "https://meet.google.com/abc-defg-hij",
      });
    }
    return mockResponse({});
  };

  try {
    const response = await handler(makeEvent(validBooking()));
    const eventRequest = calls.find((call) => call.url.includes("/events?"));
    const eventLookup = calls.find(
      (call) =>
        call.url.includes("/events/created-event") &&
        call.options.method !== "PATCH",
    );
    const inviteUpdate = calls.find((call) => call.options.method === "PATCH");
    const eventBody = JSON.parse(eventRequest.options.body);
    const updateBody = JSON.parse(inviteUpdate.options.body);
    const start = new Date(eventBody.start.dateTime);
    const end = new Date(eventBody.end.dateTime);

    assert.equal(response.statusCode, 201);
    assert.equal(JSON.parse(response.body).meetLink, "https://meet.google.com/abc-defg-hij");
    assert.equal(end.getTime() - start.getTime(), 30 * 60 * 1000);
    assert.deepEqual(eventBody.attendees, [
      { email: "avery@example.com", displayName: "Avery Smith" },
      { email: "teammate@example.com" },
      { email: "codecrushhub@gmail.com", displayName: "CodeCrush Hub" },
    ]);
    assert.equal(eventBody.conferenceData.createRequest.conferenceSolutionKey.type, "hangoutsMeet");
    assert.match(eventRequest.url, /sendUpdates=all/);
    assert.ok(eventLookup);
    assert.match(inviteUpdate.url, /sendUpdates=all/);
    assert.match(updateBody.description, /https:\/\/meet\.google\.com\/abc-defg-hij/);
  } finally {
    globalThis.fetch = originalFetch;
    restoreEnvironment(previousValues);
  }
});

test("rejects a time that is already busy without creating an event", async () => {
  const previousValues = Object.fromEntries(
    environmentKeys.map((key) => [key, process.env[key]]),
  );
  const originalFetch = globalThis.fetch;
  let eventCreated = false;
  configureEnvironment();

  globalThis.fetch = async (url) => {
    if (String(url) === "https://oauth2.googleapis.com/token") {
      return mockResponse({ access_token: "access-token" });
    }
    if (String(url) === "https://www.googleapis.com/calendar/v3/freeBusy") {
      return mockResponse({
        calendars: { primary: { busy: [{ start: "busy", end: "busy" }] } },
      });
    }
    eventCreated = true;
    return mockResponse({});
  };

  try {
    const response = await handler(makeEvent(validBooking()));

    assert.equal(response.statusCode, 409);
    assert.equal(eventCreated, false);
  } finally {
    globalThis.fetch = originalFetch;
    restoreEnvironment(previousValues);
  }
});

test("rejects invalid CC emails before contacting Google", async () => {
  const previousValues = Object.fromEntries(
    environmentKeys.map((key) => [key, process.env[key]]),
  );
  const originalFetch = globalThis.fetch;
  let googleCalled = false;
  configureEnvironment();
  globalThis.fetch = async () => {
    googleCalled = true;
    return mockResponse({});
  };

  try {
    const response = await handler(
      makeEvent(validBooking({ ccParticipants: ["not-an-email"] })),
    );

    assert.equal(response.statusCode, 400);
    assert.equal(googleCalled, false);
  } finally {
    globalThis.fetch = originalFetch;
    restoreEnvironment(previousValues);
  }
});

test("reports an explicit setup error when Google OAuth is not configured", async () => {
  const previousValues = Object.fromEntries(
    environmentKeys.map((key) => [key, process.env[key]]),
  );
  const originalFetch = globalThis.fetch;
  for (const key of environmentKeys) delete process.env[key];
  process.env.BOOKING_ALLOWED_ORIGINS = "https://booking.example";
  globalThis.fetch = async () => {
    throw new Error("Google should not be contacted before OAuth is configured.");
  };

  try {
    const response = await handler(makeEvent(validBooking()));

    assert.equal(response.statusCode, 503);
    assert.match(JSON.parse(response.body).error, /being set up/);
  } finally {
    globalThis.fetch = originalFetch;
    restoreEnvironment(previousValues);
  }
});
