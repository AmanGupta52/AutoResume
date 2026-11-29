'use strict';
const jwt = require('jsonwebtoken');
const User = require('../models/User');
const { HttpError } = require('./error');

function signToken(config, user) {
  return jwt.sign({ sub: String(user._id), v: user.tokenVersion }, config.jwtSecret, { expiresIn: config.jwtExpiresIn });
}

function requireAuth(config) {
  return async (req, _res, next) => {
    try {
      const header = req.headers.authorization || '';
      const token = header.startsWith('Bearer ') ? header.slice(7) : '';
      if (!token) throw new HttpError(401, 'UNAUTHORIZED', 'Please log in.');
      let payload;
      try {
        payload = jwt.verify(token, config.jwtSecret);
      } catch (e) {
        throw new HttpError(401, 'UNAUTHORIZED', 'Your session has expired. Please log in again.');
      }
      const user = await User.findById(payload.sub);
      if (!user || !user.verified || user.tokenVersion !== payload.v) {
        throw new HttpError(401, 'UNAUTHORIZED', 'Your session has expired. Please log in again.');
      }
      req.user = user;
      next();
    } catch (e) {
      next(e);
    }
  };
}

/**
 * Like requireAuth, but a request with NO token is let through as a guest (req.user = { _id: 'guest:<ip>', guest: true }).
 * A request that sends a token must still have a valid one, so an expired login is told to log in again.
 * Used only for the AI routes, so people can try the app without an account. Resumes always need a real login.
 */
function optionalAuth(config) {
  const strict = requireAuth(config);
  return (req, res, next) => {
    const header = req.headers.authorization || '';
    const token = header.startsWith('Bearer ') ? header.slice(7).trim() : '';
    if (token) return strict(req, res, next);
    req.user = { _id: 'guest:' + (req.ip || 'unknown'), guest: true };
    next();
  };
}

module.exports = { signToken, requireAuth, optionalAuth };
