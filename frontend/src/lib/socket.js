// src/lib/socket.js
// Socket.io client setup with fresh token provider on reconnect & destroy helper

import { io } from 'socket.io-client';
import { getToken } from './auth';

const PRIVATE_LAN_HOST_REGEX =
  /^(10\.\d{1,3}\.\d{1,3}\.\d{1,3}|192\.168\.\d{1,3}\.\d{1,3}|172\.(1[6-9]|2\d|3[0-1])\.\d{1,3}\.\d{1,3})$/;

const getSocketURL = () => {
  const configured = process.env.NEXT_PUBLIC_SOCKET_URL;
  const isConfiguredProd =
    configured && !configured.includes('localhost') && !configured.includes('127.0.0.1');

  // Always honor explicit production Socket URL
  if (isConfiguredProd) {
    return configured;
  }

  // Local LAN mobile testing fallback
  if (typeof window !== 'undefined' && window.location.hostname) {
    const hostname = window.location.hostname;
    if (PRIVATE_LAN_HOST_REGEX.test(hostname)) {
      return `http://${hostname}:5000`;
    }
  }

  return configured || 'http://localhost:5000';
};

let socket = null;

export function getSocket() {
  if (!socket) {
    socket = io(getSocketURL(), {
      auth: (cb) => {
        cb({ token: getToken() });
      },
      autoConnect: false,
      reconnection: true,
      reconnectionDelay: 1000,
      reconnectionAttempts: 10,
      timeout: 20000,
    });
  }
  return socket;
}

export function connectSocket() {
  const s = getSocket();
  if (!s.connected) {
    s.connect();
  }
  return s;
}

export function disconnectSocket() {
  if (socket && socket.connected) {
    socket.disconnect();
  }
}

export function destroySocket() {
  if (socket) {
    socket.disconnect();
    socket = null;
  }
}

export function subscribeToBooking(bookingId, callbacks = {}) {
  const s = getSocket();

  if (callbacks.onLocationUpdate) {
    s.on(`booking:${bookingId}:location`, callbacks.onLocationUpdate);
  }
  if (callbacks.onStatusUpdate) {
    s.on(`booking:${bookingId}:status`, callbacks.onStatusUpdate);
  }

  return () => {
    s.off(`booking:${bookingId}:location`);
    s.off(`booking:${bookingId}:status`);
  };
}

export function emitDriverLocation(lat, lng) {
  const s = getSocket();
  s.emit('driver:location', { lat, lng });
}

export function emitDriverStatus(status) {
  const s = getSocket();
  s.emit('driver:status', { status });
}

export default getSocket;
