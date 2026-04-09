// ===============================
// 🌐 BASE URL
// ===============================
const BASE_URL = "http://localhost:2000/api";


// ===============================
// 📅 LOAD EVENTS (index.html)
// ===============================
async function loadEvents() {
    const container = document.getElementById("events-container");
    if (!container) return;

    try {
        const res = await fetch(`${BASE_URL}/events`);
        const events = await res.json();

        container.innerHTML = "";

        if (events.length === 0) {
            container.innerHTML = "<p>No events available</p>";
            return;
        }

        events.forEach(event => {
            container.innerHTML += `
                <div class="event-card">
                    <h2>${event.event_name}</h2>
                    <p>📅 ${new Date(event.event_date).toLocaleDateString()}</p>
                    <p>📍 ${event.location}</p>
                    <p>
                        🎟️ ${
                            event.event_type === "limited"
                            ? `Limited (${event.max_slots} slots)`
                            : "Unlimited"
                        }
                    </p>

                    <button onclick="viewEvent(${event.event_id})">
                        View Details
                    </button>
                </div>
            `;
        });

    } catch (err) {
        console.error("Error loading events:", err);
        container.innerHTML = "<p style='color:white;'>❌ Failed to load events</p>";
    }
}


// ===============================
// 🔄 NAVIGATION
// ===============================
function viewEvent(id) {
    window.location.href = `events.html?id=${id}`;
}


// ===============================
// 📄 LOAD EVENT DETAILS (events.html)
// ===============================
async function loadEventDetails() {
    const nameEl = document.getElementById("event-name");
    if (!nameEl) return;

    const params = new URLSearchParams(window.location.search);
    const eventId = params.get("id");

    if (!eventId) return;

    try {
        const res = await fetch(`${BASE_URL}/events/${eventId}`);
        const event = await res.json();

        document.getElementById("event-name").innerText = event.event_name;
        document.getElementById("event-date").innerText =
            "📅 " + new Date(event.event_date).toLocaleDateString();
        document.getElementById("event-location").innerText =
            "📍 " + event.location;
        document.getElementById("event-description").innerText =
            "📝 " + event.description;

        document.getElementById("event-type").innerText =
            event.event_type === "limited"
                ? "🎟️ Limited Event"
                : "♾️ Unlimited Event";

        document.getElementById("event-slots").innerText =
            event.event_type === "limited"
                ? "👥 Max Slots: " + event.max_slots
                : "No slot limit";

    } catch (err) {
        console.error("Error loading event details:", err);
    }
}


// ===============================
// 📝 REDIRECT TO BOOKING
// ===============================
function goToRegister() {
    const params = new URLSearchParams(window.location.search);
    const eventId = params.get("id");

    if (!eventId) return;

    window.location.href = `booking.html?event_id=${eventId}`;
}


// ===============================
// 👤 HANDLE REGISTRATION (booking.html)
// ===============================
async function handleRegistration(e) {
    const form = document.getElementById("regForm");
    if (!form) return;

    e.preventDefault();

    const params = new URLSearchParams(window.location.search);
    const eventId = params.get("event_id");

    if (!eventId) {
        alert("❌ No event selected");
        return;
    }

    const data = {
        name: document.getElementById("name").value,
        email: document.getElementById("email").value,
        uid: document.getElementById("uid").value,
        college: document.getElementById("college").value,
        phone: document.getElementById("phone").value,
        user_type: document.getElementById("userType").value.toLowerCase(),
        event_id: eventId
    };

    const message = document.getElementById("message");

    if (!data.user_type) {
        message.innerHTML = "⚠️ Please select participant type";
        message.className = "error";
        return;
    }

    try {
        const res = await fetch(`${BASE_URL}/register`, {
            method: "POST",
            headers: {"Content-Type": "application/json"},
            body: JSON.stringify(data)
        });

        const result = await res.json();

        if (result.success) {
            message.innerHTML = "✅ Registration Successful!";
            message.className = "success";
            form.reset();
        } else {
            message.innerHTML = "❌ Registration failed";
            message.className = "error";
        }

    } catch (err) {
        console.error("Registration error:", err);
        message.innerHTML = "❌ Server Error!";
        message.className = "error";
    }
}


// ===============================
// ➕ ADD EVENT (admin.html)
// ===============================
async function handleAddEvent(e) {
    const form = document.getElementById("eventForm");
    if (!form) return;

    e.preventDefault();

    const data = {
        event_name: document.getElementById("eventName").value,
        location: document.getElementById("location").value,
        event_date: document.getElementById("eventDate").value,
        description: document.getElementById("description").value,
        event_type: document.getElementById("eventType").value,
        max_slots: document.getElementById("maxSlots").value || null
    };

    const msg = document.getElementById("eventMsg");

    if (!data.event_type) {
        msg.innerHTML = "⚠️ Select event type";
        return;
    }

    try {
        const res = await fetch(`${BASE_URL}/add-event`, {
            method: "POST",
            headers: {"Content-Type": "application/json"},
            body: JSON.stringify(data)
        });

        const result = await res.json();

        if (result.success) {
            msg.innerHTML = "✅ Event Added Successfully!";
            form.reset();
            window.location.reload();
        } else {
            msg.innerHTML = "❌ Failed to add event";
        }

    } catch (err) {
        console.error(err);
        msg.innerHTML = "❌ Server Error";
    }
}


// ===============================
// 📊 VIEW ALL DATA
// ===============================
window.viewData = async function () {
    const res = await fetch(`${BASE_URL}/all-data`);
    const data = await res.json();

    let html = `
    <table>
        <tr>
            <th>Name</th>
            <th>Email</th>
            <th>Event</th>
        </tr>
    `;

    data.forEach(r => {
        html += `
        <tr>
            <td>${r.name}</td>
            <td>${r.email}</td>
            <td>${r.event_name}</td>
        </tr>`;
    });

    html += `</table>`;

    document.getElementById("dataContainer").innerHTML = html;
};


// ===============================
// 📊 EVENT-WISE REPORT
// ===============================
window.viewEventReport = async function (eventId) {
    const res = await fetch(`${BASE_URL}/all-data`);
    const data = await res.json();

    const filtered = data.filter(
        r => Number(r.event_id) === Number(eventId)
    );

    let html = `
    <h3>Event Report</h3>
    <table>
        <tr>
            <th>Name</th>
            <th>Email</th>
        </tr>
    `;

    if (filtered.length === 0) {
        html += `<tr><td colspan="2">No registrations</td></tr>`;
    }

    filtered.forEach(r => {
        html += `
        <tr>
            <td>${r.name}</td>
            <td>${r.email}</td>
        </tr>`;
    });

    html += `</table>`;

    document.getElementById("dataContainer").innerHTML = html;
};


// ===============================
// 📄 DOWNLOAD REPORT
// ===============================
window.downloadReport = function () {
    window.open(`${BASE_URL}/report`);
};


// ===============================
// ❌ DELETE EVENT
// ===============================
window.deleteEvent = async function(id) {
    if (!confirm("Delete this event?")) return;

    await fetch(`${BASE_URL}/delete-event/${id}`, {
        method: "DELETE",
        headers: {
            "admin-password": "admin123"
        }
    });

    alert("Deleted ✅");
    window.location.reload();
};


// ===============================
// ===============================
// ✏️ EDIT EVENT (FULL UPDATE)
// ===============================
window.editEvent = async function(id) {
    const name = prompt("New Event Name:");
    const eventLocation = prompt("New Location:");
    const date = prompt("New Date (YYYY-MM-DD):");
    const description = prompt("New Description:");
    const eventType = prompt("Event Type (limited/unlimited):");

    let maxSlots = null;

    if (eventType === "limited") {
        maxSlots = prompt("Max Slots:");
    }

    // ❌ Handle cancel / empty input
    if (!name || !eventLocation || !date || !description || !eventType) {
        alert("⚠️ All fields are required!");
        return;
    }

    try {
        const res = await fetch(`${BASE_URL}/update-event/${id}`, {
            method: "PUT",
            headers: {
                "Content-Type": "application/json"
            },
            body: JSON.stringify({
                event_name: name,
                location: eventLocation,
                event_date: date,
                description: description,
                event_type: eventType,
                max_slots: maxSlots
            })
        });

        const result = await res.json();

        if (result.success) {
            alert("Updated ✅");

            // 🔥 OPTIONAL: update UI (basic version)
            updateEventInUI(id, name, eventLocation, date);

        } else {
            alert("❌ Update failed");
        }

    } catch (err) {
        console.error(err);
        alert("❌ Server error");
    }
};


// ===============================
// 🚀 INIT
// ===============================
window.onload = function () {
    loadEvents();
    loadEventDetails();

    const regForm = document.getElementById("regForm");
    if (regForm) regForm.addEventListener("submit", handleRegistration);

    const eventForm = document.getElementById("eventForm");
    if (eventForm) eventForm.addEventListener("submit", handleAddEvent);
};