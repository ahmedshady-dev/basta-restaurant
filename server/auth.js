'use strict';

/* Accounts: passwords, sessions and who is allowed to do what.
 *
 * Three roles, and the difference between them is only ever decided here on
 * the server, never in the browser:
 *
 *   owner     everything, including the people list and adding staff
 *   staff     the order and booking queues
 *   customer  their own orders and bookings
 *
 * Passwords are never stored, only a scrypt hash and the salt it was made
 * with. Sessions are a random token in an HttpOnly cookie; the database keeps
 * a SHA-256 of the token, so a copy of the database is not a set of live
 * logins. */

const crypto = require('node:crypto');

const SESSION_COOKIE = 'basta_session';
const SESSION_DAYS = 7;
const ROLES = ['owner', 'staff', 'customer'];

function hashPassword(password, salt = crypto.randomBytes(16).toString('hex')) {
    return { hash: crypto.scryptSync(password, salt, 64).toString('hex'), salt };
}

function verifyPassword(password, hash, salt) {
    if (typeof password !== 'string' || !hash || !salt) return false;
    const candidate = crypto.scryptSync(password, salt, 64);
    const expected = Buffer.from(hash, 'hex');
    return candidate.length === expected.length && crypto.timingSafeEqual(candidate, expected);
}

function tokenHash(token) {
    return crypto.createHash('sha256').update(token).digest('hex');
}

function createSession(db, userId) {
    const token = crypto.randomBytes(32).toString('hex');
    const expiresAt = new Date(Date.now() + SESSION_DAYS * 24 * 60 * 60 * 1000).toISOString();
    db.prepare('INSERT INTO sessions (token_hash, user_id, expires_at) VALUES (?, ?, ?)')
        .run(tokenHash(token), userId, expiresAt);
    return { token, expiresAt };
}

/** The user behind a session token, or null if it is unknown, expired or the
 *  account has been switched off. */
function readSession(db, token) {
    if (!token) return null;

    const row = db.prepare(`
        SELECT s.token_hash AS tokenHash, s.expires_at AS expiresAt,
               u.id, u.name, u.phone, u.role, u.active
        FROM sessions s
        JOIN users u ON u.id = s.user_id
        WHERE s.token_hash = ?
    `).get(tokenHash(token));

    if (!row) return null;
    if (row.active !== 1 || row.expiresAt < new Date().toISOString()) {
        db.prepare('DELETE FROM sessions WHERE token_hash = ?').run(row.tokenHash);
        return null;
    }
    return { id: row.id, name: row.name, phone: row.phone, role: row.role };
}

function destroySession(db, token) {
    if (!token) return;
    db.prepare('DELETE FROM sessions WHERE token_hash = ?').run(tokenHash(token));
}

/** Find a user by phone, which is what people sign in with. */
function findByPhone(db, phone) {
    return db.prepare('SELECT * FROM users WHERE phone = ?').get(phone) || null;
}

function createUser(db, { name, phone, password, role = 'customer' }) {
    if (!ROLES.includes(role)) throw new Error(`unknown role: ${role}`);
    const { hash, salt } = hashPassword(password);
    const { lastInsertRowid } = db.prepare(`
        INSERT INTO users (name, phone, role, password_hash, password_salt)
        VALUES (?, ?, ?, ?, ?)
    `).run(name, phone, role, hash, salt);
    return Number(lastInsertRowid);
}

/** Make sure the restaurant has an owner, so there is always a way in.
 *  Returns null when an owner already exists. */
function ensureOwner(db, { phone, password }) {
    const existing = db.prepare("SELECT id FROM users WHERE role = 'owner' LIMIT 1").get();
    if (existing) return null;

    const id = createUser(db, { name: 'Restaurant owner', phone, password, role: 'owner' });
    return { id, phone, password };
}

/** "a=1; basta_session=abc; b=2" -> { basta_session: "abc" } */
function readCookies(header) {
    const cookies = {};
    if (typeof header !== 'string') return cookies;
    for (const part of header.split(';')) {
        const index = part.indexOf('=');
        if (index === -1) continue;
        const name = part.slice(0, index).trim();
        if (!name) continue;
        cookies[name] = decodeURIComponent(part.slice(index + 1).trim());
    }
    return cookies;
}

function sessionCookie(token, { clear = false } = {}) {
    const parts = [
        `${SESSION_COOKIE}=${clear ? '' : token}`,
        'Path=/',
        'HttpOnly',
        'SameSite=Lax',
        `Max-Age=${clear ? 0 : SESSION_DAYS * 24 * 60 * 60}`
    ];
    return parts.join('; ');
}

module.exports = {
    SESSION_COOKIE,
    SESSION_DAYS,
    ROLES,
    hashPassword,
    verifyPassword,
    createSession,
    readSession,
    destroySession,
    findByPhone,
    createUser,
    ensureOwner,
    readCookies,
    sessionCookie
};
