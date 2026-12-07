const { MailNotSentError, BadUserRequestError, NotFoundError, UnAuthorizedError } =
    require('../middleware/errors')
require('dotenv').config();
const _ = require('lodash')
const bcrypt = require('bcrypt')
const crypto = require('crypto');
const User = require("../models/userModel");
const Staff = require("../models/staffModel");
const Student = require("../models/studentModel");
const Token = require('../models/tokenModel')

const {
    userSignUpValidator,
    userLogInValidator,
    forgotPasswordValidator,
    resetPasswordValidator,
} = require("../validators/userValidator");
const { SENDMAIL, GETMAIL } = require('../utils/mailHandler');



const userSignUp = async (req, res, next) => {
    const { error } = userSignUpValidator(req.body);
    if (error) throw error;

    const email = req.body.email.trim().toLowerCase();

    // Check existing Student, Parent and Staff records
    const [isStudent, isParent, staffRecord] = await Promise.all([
        Student.findOne({ email }),
        Student.findOne({ parentEmail: email }),
        Staff.findOne({ email })
    ]);

    // Check whether this email is associated with three roles
    if (staffRecord && isParent && isStudent) {
        throw new BadUserRequestError(
            "Student access with this email address has been withdrawn because one email address cannot be associated with more than two roles. You already have Staff and Parent access with this email address. To register for Student access, please use a different email address."
        );
    }

    // Check whether a login account already exists
    const existingUser = await User.findOne({ email });

    if (existingUser) {
        throw new BadUserRequestError(
            "Error: an account with this email already exists. Please log in."
        );
    }

    // Prepare User data without trusting role information from the signup form
    const userData = { ...req.body };

    userData.email = email;

    delete userData.userRole;
    delete userData.otherRole;
    delete userData.isAdmin;
    delete userData.isParent;
    delete userData.isStudent;

    // Assign roles based on existing database records
    if (staffRecord) {

        // Staff remains the primary role
        userData.userRole = staffRecord.role;

        // Previously inactive staff must not regain admin privileges
        userData.isAdmin = staffRecord.isActive === true
            ? staffRecord.isAdmin
            : false;

        if (isParent) {
            userData.otherRole = "parent";
        } else if (isStudent) {
            userData.otherRole = "student";
        }

    } else if (isParent && isStudent) {

        // Parent is primary when there is no Staff record
        userData.userRole = "parent";
        userData.otherRole = "student";

        userData.isAdmin = false;

    } else if (isParent) {

        userData.userRole = "parent";
        userData.isAdmin = false;

    } else if (isStudent) {

        userData.userRole = "student";
        userData.isAdmin = false;

    } else {

        // No matching Student, Parent or Staff record
        userData.userRole = "user";
        userData.isAdmin = false;
    }

    // Create the login account
    const newUser = await User.create(userData);

    // Reactivate an inactive Staff record only after successful account creation
    if (staffRecord && staffRecord.isActive !== true) {
        staffRecord.isActive = true;
        await staffRecord.save();
    }

    const token = newUser.generateToken();

    res.header('token', token).status(201).json({
        status: "Success",
        message: "User created successfully",
        user: _.omit(newUser.toObject(), ['password'])
    });
};



const userLogIn = async (req, res, next) => {
    const { error } = userLogInValidator(req.body);
    if (error) throw error

    const user = await User.findOne({ email: req.body.email });
    if (!user) throw new UnAuthorizedError("Error: invalid email or password");

    const isValidPassword = await user.comparePassword(req.body.password)
    if (!isValidPassword) throw new UnAuthorizedError("Error: invalid email or password");

    const access_token = user.generateToken()
    res.header('access_token', access_token).status(200).json({
        status: "Success",
        message: "Successfully logged in",
        user: _.omit(user.toObject(), ['password']),
        access_token: access_token
    });
}


const forgotPassword = async (req, res) => {
    const { error } = forgotPasswordValidator(req.body);
    if (error) throw error

    const user = await User.findOne({ email: req.body.email });
    if (!user) throw new BadUserRequestError("Error: invalid email!");
    await Token.findOneAndDelete({ userId: user._id });

    const token = await new Token({
        userId: user._id,
        token: crypto.randomBytes(32).toString("hex"),
    }).save();

    // const link = `${process.env.RESET_PASSWORD_PAGE}/user/password-reset/${user._id}/${token.token}`;
    const link = `${process.env.RESET_PASSWORD_PAGE}?userId=${user._id}&token=${token.token}`;
    await SENDMAIL(user.email, "Password Reset", link);

    res.status(200).send("Password reset link has been sent to your email account");
}


const resetPassword = async (req, res) => {
    const { error } = resetPasswordValidator(req.body);
    if (error) throw error

    const user = await User.findById(req.params.userId);
    if (!user) {
        return res.status(400).send("Invalid or expired link");
    }
    const token = await Token.findOne({
        userId: user._id,
        token: req.params.token,
    });

    if (!token) {
        return res.status(400).send("Invalid or expired link");
    }

    user.password = req.body.password;
    await user.save();
    await token.deleteOne();

    res.status(200).send("Password reset is successful, you can now log in with your new password");
}

const getUserEmail = async (req, res) => {
    const { userId, token: resetToken } = req.params;

    const user = await User.findById(userId);
    if (!user) return res.status(400).send("Invalid or expired link");

    const token = await Token.findOne({
        userId: user._id,
        token: resetToken
    });

    if (!token) return res.status(400).send("Invalid or expired link");

    res.status(200).json({
        status: "Success",
        message: "Email verified successfully",
        user: _.omit(user.toObject(), ['password'])
    });
};

const portalRedirect = async (req, res) => {
    let role = req.user.role;
    let other_role = req.user.other_role;
    res.status(200).json({
        status: "Success",
        message: `Successfully authenticated as ${role}`,
        role,
        other_role
    })
}

const sendMessage = async (req, res) => {
    try {
        let { fullname, email, phone, subject, message } = req.body;

        // validation
        if (!fullname || !email || !message) {
            return res.status(400).json({
                message: "Full name, email, and message are required"
            });
        }

        fullname = fullname.trim();
        email = email.trim();
        phone = phone ? phone.trim() : "";
        subject = subject ? subject.trim() : `New Message from ${fullname}`;
        message = message.trim();

        // email validation
        const emailRegex = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
        if (!emailRegex.test(email)) {
            return res.status(400).json({
                message: "Invalid email address"
            });
        }
        const success = await GETMAIL(fullname, email, phone, subject, message);
        if (!success) {
            return res.status(500).json({
                message: "Failed to send message. Please try again later."
            });
        }
        return res.status(200).json({
            message: "Message sent successfully"
        });

    } catch (error) {
        console.error("Send Message Error:", error);

        return res.status(500).json({
            message: "Server error. Please try again later."
        });
    }
};


const userAuthenticated = async (req, res) => {
    res.status(200).send("Authenticated!");
}





module.exports = { userSignUp, userLogIn, forgotPassword, resetPassword, portalRedirect, getUserEmail, sendMessage, userAuthenticated }