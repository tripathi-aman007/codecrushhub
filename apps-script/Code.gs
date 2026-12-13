const OWNER_EMAIL = 'codecrushhub@gmail.com';
const DURATION_MIN = 30;
const MAX_GUESTS = 20;

function doGet() {
  return out({ ok: true, message: 'Booking service is running.' });
}

function doPost(e) {
  try {
    const data = JSON.parse(e.postData.contents);

    if (data.website) return out({ ok: false, error: 'Request rejected.' });

    const name = String(data.name || '').trim();
    const email = String(data.email || '').trim().toLowerCase();
    const purpose = String(data.purpose || '').trim();
    if (!name || !email || !data.start || !purpose) {
      throw new Error('Missing required fields.');
    }

    const start = new Date(data.start);
    if (isNaN(start.getTime()) || start < new Date()) {
      throw new Error('Please choose a future date and time.');
    }

    const end = new Date(start.getTime() + DURATION_MIN * 60000);
    const timeZone = String(data.timeZone || 'Asia/Kolkata');
    const scheduledTime = Utilities.formatDate(
      start,
      timeZone,
      'EEE, dd MMM yyyy, h:mm a z'
    );
    const guests = getGuestEmails(email, data.cc);

    if (CalendarApp.getDefaultCalendar().getEvents(start, end).length) {
      throw new Error('That slot is already taken. Please pick another time.');
    }

    const event = Calendar.Events.insert({
      summary: 'CodeCrush Hub meeting with ' + name,
      description:
        'Booked by: ' + name + ' (' + email + ')\n\nPurpose:\n' + purpose,
      start: { dateTime: start.toISOString(), timeZone: timeZone },
      end: { dateTime: end.toISOString(), timeZone: timeZone },
      attendees: guests.map(function (guestEmail) {
        return { email: guestEmail };
      }),
      conferenceData: {
        createRequest: {
          requestId: Utilities.getUuid(),
          conferenceSolutionKey: { type: 'hangoutsMeet' }
        }
      }
    }, 'primary', { conferenceDataVersion: 1, sendUpdates: 'all' });

    if (!event || !event.id) {
      throw new Error('Google Calendar did not return a meeting event.');
    }

    let meetLink = getMeetLink(event);
    for (let attempt = 0; !meetLink && attempt < 5; attempt++) {
      Utilities.sleep(1000);
      meetLink = getMeetLink(Calendar.Events.get('primary', event.id));
    }
    if (!meetLink) {
      throw new Error('The meeting was created, but Google Meet did not return a link. Please contact CodeCrush Hub before booking again.');
    }

    const subject = 'CodeCrush Hub meeting with ' + name;
    const message = [
      'Your CodeCrush Hub meeting is booked.',
      '',
      'Name: ' + name,
      'Email: ' + email,
      'Date and time: ' + scheduledTime,
      'Provider: Google Meet',
      'Purpose: ' + purpose,
      '',
      'Join the meeting: ' + meetLink,
      '',
      'A Google Calendar invitation has also been sent.'
    ].join('\n');
    const emailSent = [];
    const emailFailures = [];

    guests.forEach(function (guestEmail) {
      try {
        GmailApp.sendEmail(guestEmail, subject, message, {
          name: 'CodeCrush Hub'
        });
        emailSent.push(guestEmail);
      } catch (error) {
        emailFailures.push(guestEmail);
      }
    });

    return out({
      ok: true,
      meetLink: meetLink,
      emailSent: emailSent,
      emailFailures: emailFailures
    });
  } catch (error) {
    return out({ ok: false, error: error.message });
  }
}

function getGuestEmails(creatorEmail, cc) {
  const emailRe = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
  const ccValues = Array.isArray(cc) ? cc : (cc ? [cc] : []);
  const submittedEmails = [OWNER_EMAIL, creatorEmail];

  ccValues.forEach(function (value) {
    String(value || '').split(/[,;\s]+/).forEach(function (address) {
      if (address) submittedEmails.push(address);
    });
  });

  const normalized = submittedEmails.map(function (address) {
    return String(address).trim().toLowerCase();
  });
  const invalid = normalized.find(function (address) {
    return !emailRe.test(address);
  });
  if (invalid) throw new Error('Invalid participant email address: ' + invalid);

  const unique = Array.from(new Set(normalized));
  if (unique.length > MAX_GUESTS) {
    throw new Error('A booking can include no more than ' + MAX_GUESTS + ' participants.');
  }
  return unique;
}

function getMeetLink(event) {
  if (event.hangoutLink) return event.hangoutLink;
  const entryPoints = event.conferenceData && event.conferenceData.entryPoints;
  const videoEntry = entryPoints && entryPoints.find(function (entryPoint) {
    return entryPoint.entryPointType === 'video';
  });
  return videoEntry ? videoEntry.uri : '';
}

function out(obj) {
  return ContentService.createTextOutput(JSON.stringify(obj))
    .setMimeType(ContentService.MimeType.JSON);
}

function authorize() {
  CalendarApp.getDefaultCalendar().getName();
  Calendar.Calendars.get('primary');
  GmailApp.getAliases();
}
