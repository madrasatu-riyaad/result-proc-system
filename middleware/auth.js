
const jwt = require('jsonwebtoken');
const User = require('../models/userModel');
const { UnAuthorizedError, BadUserRequestError } = require('./errors');

async function authenticateUser(req, res, next) {
  const authHeader = req.headers.authorization;

  if (!authHeader || !authHeader.startsWith('Bearer ')) {
    throw new BadUserRequestError("Error: You need to sign in");
  }

  const token = authHeader.split(' ')[1];

  try {
    const payload = jwt.verify(token, process.env.jwt_secret_key);

    const user = await User.findById(payload._id).select('-password');

    if (!user) {
      throw new UnAuthorizedError("Error: Your account no longer exists. Please log in again");
    }

    req.user = {
      _id: user._id,
      email: user.email,
      role: user.userRole,
      other_role: user.otherRole,
      isAdmin: user.isAdmin
    };

    next();

  } catch (err) {
    if (err instanceof UnAuthorizedError) throw err;

    throw new UnAuthorizedError("Error: unauthorised access! Log in to resume your tasks");
  }
}

module.exports = authenticateUser;
