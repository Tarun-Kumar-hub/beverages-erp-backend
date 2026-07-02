export const blockDemoUser = (req, res, next) => {
  const demoEmail = "demo@gmail.com"; // Change to your demo account email

  if (req.user.email === demoEmail) {
    return res.status(403).json({
      success: false,
      message:
        "This is a read-only demo account. Data modification is disabled.",
    });
  }

  next();
};
