// src/lib/api.js
// Axios instance with JWT interceptor

import axios from 'axios';
import { getToken, removeToken } from './auth';

const PRIVATE_LAN_HOST_REGEX =
  /^(10\.\d{1,3}\.\d{1,3}\.\d{1,3}|192\.168\.\d{1,3}\.\d{1,3}|172\.(1[6-9]|2\d|3[0-1])\.\d{1,3}\.\d{1,3})$/;

const getBaseURL = () => {
  const configured = process.env.NEXT_PUBLIC_API_URL;
  const isConfiguredProd =
    configured && !configured.includes('localhost') && !configured.includes('127.0.0.1');

  // Always honor explicit production API URL (Vercel / Render / Railway / Custom domain)
  if (isConfiguredProd) {
    return configured;
  }

  // Local LAN mobile testing fallback (e.g., opening http://192.168.x.x:3000 on phone)
  if (typeof window !== 'undefined' && window.location.hostname) {
    const hostname = window.location.hostname;
    if (PRIVATE_LAN_HOST_REGEX.test(hostname)) {
      return `http://${hostname}:5000/api`;
    }
  }

  return configured || 'http://localhost:5000/api';
};

const api = axios.create({
  baseURL: getBaseURL(),
  timeout: 20000,
  headers: {
    'Content-Type': 'application/json',
  },
});

// Request interceptor — attach JWT token and preserve dynamic baseURL resolution
api.interceptors.request.use(
  (config) => {
    config.baseURL = getBaseURL();
    const token = getToken();
    if (token) {
      config.headers.Authorization = `Bearer ${token}`;
    }
    return config;
  },
  (error) => Promise.reject(error)
);

// Response interceptor — handle 401 Unauthorized safely without reload loops
api.interceptors.response.use(
  (response) => response,
  (error) => {
    if (error.response?.status === 401) {
      removeToken();
      if (typeof window !== 'undefined' && !window.location.pathname.includes('/login')) {
        window.location.href = '/login';
      }
    }
    return Promise.reject(error);
  }
);

export default api;

// Auth endpoints
export const authAPI = {
  login: (data) => api.post('/auth/login', data),
  register: (data) => api.post('/auth/register', data),
  googleAuth: (data) => api.post('/auth/google', data),
  me: () => api.get('/auth/me'),
  logout: () => api.post('/auth/logout'),
};

// User endpoints
export const userAPI = {
  getProfile: () => api.get('/user/profile'),
  updateProfile: (data) => api.put('/user/profile', data),
  getHistory: () => api.get('/user/bookings'),
};

// Booking endpoints
export const bookingAPI = {
  create: (data, config = {}) => api.post('/bookings', data, config),
  getAll: (params) => api.get('/bookings', { params }),
  getById: (id) => api.get(`/bookings/${id}`),
  cancel: (id) => api.patch(`/bookings/${id}/cancel`),
  updateStatus: (id, status) => api.patch(`/bookings/${id}/status`, { status }),
};

// Ambulance endpoints
export const ambulanceAPI = {
  getNearby: (lat, lng, radius = 10) =>
    api.get('/ambulances/nearby', { params: { lat, lng, radius } }),
  getAll: (params) => api.get('/ambulances', { params }),
  getById: (id) => api.get(`/ambulances/${id}`),
  create: (data) => api.post('/ambulances', data),
  update: (id, data) => api.put(`/ambulances/${id}`, data),
  delete: (id) => api.delete(`/ambulances/${id}`),
};

// Driver endpoints
export const driverAPI = {
  getAll: (params) => api.get('/drivers', { params }),
  getById: (id) => api.get(`/drivers/${id}`),
  create: (data) => api.post('/drivers', data),
  update: (id, data) => api.put(`/drivers/${id}`, data),
  delete: (id) => api.delete(`/drivers/${id}`),
  toggleOnline: (status) => api.patch('/driver/status', { isOnline: status }),
  getActiveBooking: () => api.get('/driver/active-booking'),
  updateBookingStatus: (id, status) =>
    api.patch(`/bookings/${id}/status`, { status }),
};

// Admin endpoints
export const adminAPI = {
  getStats: () => api.get('/admin/stats'),
  getBookings: (params) => api.get('/admin/bookings', { params }),
  getUsers: (params) => api.get('/admin/users', { params }),
  getReports: () => api.get('/admin/reports'),
};

// SMS & Push Notification endpoints
export const notificationAPI = {
  getAll: (params) => api.get('/notifications', { params }),
  send: (data) => api.post('/notifications/send', data),
  markAsRead: (id) => api.patch(`/notifications/${id}/read`),
  markAllAsRead: () => api.patch('/notifications/read-all'),
  remove: (id) => api.delete(`/notifications/${id}`),
};

// Post-Trip Online Payment endpoints
export const paymentAPI = {
  pay: (data) => api.post('/payments/pay', data),
  getByBooking: (bookingId) => api.get(`/payments/booking/${encodeURIComponent(bookingId)}`),
  getMyPayments: () => api.get('/payments/my'),
};
