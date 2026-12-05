const express = require("express"); //node server.js
const cors = require("cors");
const path = require("path");
const { createClient } = require("@supabase/supabase-js");
const fs = require("fs");
const crypto = require("crypto");
require("dotenv").config({ path: path.join(__dirname, ".env") });
const cookieParser = require("cookie-parser");
const rateLimit = require("express-rate-limit");
const helmet = require("helmet");

const app = express();
app.set("trust proxy", 1);
const supabaseUrl = process.env.SUPABASE_URL;
const supabaseAnonKey = process.env.SUPABASE_ANON_KEY;
const supabaseServiceRoleKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
if (!supabaseUrl || !supabaseAnonKey) {
  throw new Error(
    "Set SUPABASE_URL and SUPABASE_ANON_KEY in Backend/.env or the hosting environment."
  );
}
if (!supabaseServiceRoleKey) {
  throw new Error(
    "Set SUPABASE_SERVICE_ROLE_KEY in Backend/.env or the hosting environment."
  );
}

const supabaseAuthClient = createClient(supabaseUrl, supabaseAnonKey, {
  auth: {
    autoRefreshToken: false,
    persistSession: false,
  },
});
const supabaseServiceClient = createClient(supabaseUrl, supabaseServiceRoleKey);

async function requireAdmin(req, res, next) {
  try {
    const accessToken = req.cookies?.["datapulse360-admin"];

    if (!accessToken) {
      return res.status(401).send("Authentication required.");
    }

    const { data, error } = await supabaseAuthClient.auth.getUser(accessToken);

    if (error || !data.user) {
      return res.status(401).send("Invalid or expired session.");
    }

    // Check whether this user is an administrator.
    const { data: admin, error: adminError } = await supabaseServiceClient
      .from("admin_users")
      .select("user_id")
      .eq("user_id", data.user.id)
      .maybeSingle();

    if (adminError) {
      console.error("Admin verification error:", adminError.message);
      return res.status(500).send("Unable to verify administrator access.");
    }

    if (!admin) {
      return res.status(403).send("Administrator access required.");
    }

    req.user = data.user;
    next();
  } catch (error) {
    console.error("Admin authentication error:", error);
    res.status(500).send("Authentication error.");
  }
}

async function findUserIDByEmail(email) {
  const { data, error } = await supabaseServiceClient.rpc(
    "get_user_id_by_email",
    { user_email: email.trim() }
  );
  if (error) throw error;
  return data;
}

app.use(
  //Protects against common web-based attacks -- Specifically prevents loading the website via other websites, which in turn can prevent admin permissions from leaking
  helmet({
    contentSecurityPolicy: {
      useDefaults: true,
      directives: {
        "script-src": ["'self'", "'unsafe-inline'", "https://cdn.jsdelivr.net"],
        "connect-src": ["'self'", new URL(supabaseUrl).origin],
        "upgrade-insecure-requests":
          process.env.NODE_ENV === "production" ? [] : null,
      },
    },
  })
);

app.use(cors({ origin: process.env.FRONTEND_ORIGIN || false }));
app.use(express.json());
app.use(cookieParser());

const guestLimiter = rateLimit({
  //Prevents guests from spamming surveys
  windowMs: 15 * 60 * 1000,
  limit: 25, //RAISE IF TOO MANY PEOPLE ARE GETTING THIS ERROR
  standardHeaders: "draft-7",
  legacyHeaders: false,
  message: {
    success: false,
    message: "Too many attempts. Please try again later.",
    error: "Too many attempts. Please try again later.",
  },
});

app.use("/validateGuestSurveyCode", guestLimiter);
app.use("/submitSurvey/guest", guestLimiter);

app.use("/admin", requireAdmin);

app.use((req, res, next) => {
  const adminPages = [
    "/adminwebsite/adminhome.html",
    "/adminwebsite/adminsurveys.html",
    "/adminwebsite/adminresults.html",
    "/adminwebsite/admininvites.html",
  ];

  let requestPath;
  try {
    requestPath = path.posix
      .normalize(decodeURIComponent(req.path))
      .toLowerCase();
  } catch {
    return res.status(400).send("Bad request");
  }
  if (adminPages.includes(requestPath)) {
    return requireAdmin(req, res, next);
  }

  next();
});

app.use(express.static(path.join(__dirname, "..", "Frontend")));

app.get("/testSurvey/:id", requireAdmin, async (req, res) => {
  try {
    const { data, error } = await supabaseServiceClient
      .from("surveys")
      .select("*")
      .eq("survey_id", req.params.id)
      .maybeSingle();

    if (error) {
      console.error("Supabase error:", error.message);
      return res.status(500).json({
        error: "Failed to retrieve survey",
      });
    }

    if (!data) {
      return res.status(404).json({
        error: "Survey not found",
      });
    }

    res.json(data);
  } catch (error) {
    console.error(error);
    res.status(500).json({
      error: "Server error",
    });
  }
});

const surveysDirectory = path.join(__dirname, "surveys");

function generateSurveyID() {
  return crypto.randomBytes(6).toString("hex").toUpperCase();
}

var surveyIDLookupTable = {};

function loadSurveyIDs() {
  const files = fs.readdirSync(surveysDirectory);
  for (const file of files) {
    if (!file.endsWith(".json")) {
      continue;
    }

    try {
      const filePath = path.join(surveysDirectory, file);
      const surveyData = JSON.parse(fs.readFileSync(filePath, "utf8"));

      if (surveyData.surveyID) {
        surveyIDLookupTable[surveyData.surveyID] = surveyData;
      }
    } catch (error) {
      console.error(`Error loading ${file}:`, error.message);
    }
  }
}

if (!fs.existsSync(surveysDirectory)) {
  fs.mkdirSync(surveysDirectory, { recursive: true });
}
loadSurveyIDs();

app.get("/", (req, res) => {
  res.sendFile(path.join(__dirname, "..", "Frontend", "notSignedIn.html"));
});

app.get("/admin/home", (req, res) => {
  res.sendFile(
    path.join(__dirname, "..", "Frontend", "AdminWebsite", "adminHome.html")
  );
});

app.get("/inviteeHome", (req, res) => {
  res.sendFile(
    path.join(__dirname, "..", "Frontend", "nonAccountHolderAnswering.html")
  );
});

app.get("/admin/surveys", (req, res) => {
  res.sendFile(
    path.join(__dirname, "..", "Frontend", "AdminWebsite", "adminSurveys.html")
  );
});

app.get("/admin/results", (req, res) => {
  res.sendFile(
    path.join(__dirname, "..", "Frontend", "AdminWebsite", "adminResults.html")
  );
});

app.get("/admin/invites", (req, res) => {
  res.sendFile(
    path.join(__dirname, "..", "Frontend", "AdminWebsite", "adminInvites.html")
  );
});

//User File Paths
app.get("/user/home", (req, res) => {
  res.sendFile(
    path.join(__dirname, "..", "Frontend", "NormalUserWebsite", "userHome.html")
  );
});

app.get("/user/surveys", (req, res) => {
  res.sendFile(
    path.join(
      __dirname,
      "..",
      "Frontend",
      "NormalUserWebsite",
      "userSurveys.html"
    )
  );
});

app.get("/user/results", (req, res) => {
  res.sendFile(
    path.join(
      __dirname,
      "..",
      "Frontend",
      "NormalUserWebsite",
      "userResults.html"
    )
  );
});

app.get("/user/invites", (req, res) => {
  res.sendFile(
    path.join(
      __dirname,
      "..",
      "Frontend",
      "NormalUserWebsite",
      "userInvites.html"
    )
  );
});

app.get("/healthz", (req, res) => {
  res.json({ status: "ok" });
});

app.use("/images", express.static(path.join(__dirname, "..", "images")));

app.get("/api/config", (req, res) => {
  res.json({ supabaseUrl, supabaseAnonKey });
});

app.get("/api/me", async (req, res) => {
  const authorization = req.get("authorization");
  const accessToken = authorization?.startsWith("Bearer ")
    ? authorization.slice("Bearer ".length)
    : null;

  if (!accessToken) {
    return res
      .status(401)
      .json({ error: "A valid sign-in session is required." });
  }

  const { data, error } = await supabaseAuthClient.auth.getUser(accessToken);
  if (error) {
    return res
      .status(401)
      .json({ error: "The sign-in session is invalid or expired." });
  }

  res.json({ user: data.user });
});

app.get("/user/myResponses", async (req, res) => {
  try {
    const authorization = req.get("authorization");
    const accessToken = authorization?.startsWith("Bearer ")
      ? authorization.slice("Bearer ".length)
      : null;
    if (!accessToken)
      return res.status(401).json({ error: "Authentication required." });

    const { data: authData, error: authError } =
      await supabaseAuthClient.auth.getUser(accessToken);
    if (authError || !authData.user)
      return res.status(401).json({ error: "Invalid session." });

    const { data: responses, error } = await supabaseServiceClient
      .from("survey_responses")
      .select(
        "SurveyID, OriginalUserAnswers, AggregateInviteeAnswers, InviteesWhoHaveAnswered"
      )
      .eq("OriginalUserID", authData.user.id);
    if (error)
      return res.status(500).json({ message: "Failed to load responses." });
    if (responses.length === 0) return res.json([]);

    const { data: surveys, error: surveyError } = await supabaseServiceClient
      .from("surveys")
      .select("survey_id, title, questions")
      .in(
        "survey_id",
        responses.map((r) => r.SurveyID)
      );
    if (surveyError)
      return res.status(500).json({ message: "Failed to load surveys." });

    res.json(
      responses.map((r) => {
        const s = surveys.find((s) => s.survey_id === r.SurveyID);
        return {
          surveyID: r.SurveyID,
          title: s?.title,
          questions: s?.questions || [],
          answers: r.OriginalUserAnswers,
          // { question_1: { "3": 2, "5": 1 } } = counts of each answer from peers
          peerAnswers: r.AggregateInviteeAnswers || {},
          peersAnswered: (r.InviteesWhoHaveAnswered || []).length,
        };
      })
    );
  } catch (err) {
    console.error(err);
    res.status(500).json({ message: "Internal server error" });
  }
});
function csvCell(value) {
  let text = String(value ?? "");
  // Stop spreadsheet apps from treating text as a formula
  if (/^[=+\-@]/.test(text)) text = "'" + text;
  return `"${text.replace(/"/g, '""')}"`;
}

app.get("/user/myResponses/:surveyID/csv", async (req, res) => {
  try {
    const authorization = req.get("authorization");
    const accessToken = authorization?.startsWith("Bearer ")
      ? authorization.slice("Bearer ".length)
      : null;
    if (!accessToken)
      return res.status(401).json({ error: "Authentication required." });

    const { data: authData, error: authError } =
      await supabaseAuthClient.auth.getUser(accessToken);
    if (authError || !authData.user)
      return res.status(401).json({ error: "Invalid session." });

    const surveyID = req.params.surveyID;

    // Only this user's own response to this survey
    const { data: response, error: responseError } = await supabaseServiceClient
      .from("survey_responses")
      .select("OriginalUserAnswers, AggregateInviteeAnswers")
      .eq("SurveyID", surveyID)
      .eq("OriginalUserID", authData.user.id)
      .maybeSingle();
    if (responseError)
      return res.status(500).json({ error: "Failed to load response." });
    if (!response)
      return res.status(404).json({ error: "No submitted response found." });

    const { data: survey, error: surveyError } = await supabaseServiceClient
      .from("surveys")
      .select("title, questions")
      .eq("survey_id", surveyID)
      .maybeSingle();
    if (surveyError || !survey)
      return res.status(500).json({ error: "Failed to load survey." });

    const rows = [
      [
        "Survey",
        "Question #",
        "Question",
        "My Answer",
        "Peer Average",
        "Peer Responses",
      ],
    ];

    (survey.questions || []).forEach((q, i) => {
      const key = `question_${i + 1}`;
      const counts = response.AggregateInviteeAnswers?.[key] || {};

      let total = 0;
      let sum = 0;
      for (const [answer, n] of Object.entries(counts)) {
        total += n;
        sum += Number(answer) * n;
      }

      rows.push([
        survey.title,
        i + 1,
        q.questionText,
        response.OriginalUserAnswers?.[key] ?? "",
        total ? (sum / total).toFixed(1) : "",
        total,
      ]);
    });

    const csv =
      "\uFEFF" + rows.map((r) => r.map(csvCell).join(",")).join("\r\n");
    const safeName =
      (survey.title || "survey")
        .replace(/[^a-z0-9]+/gi, "_")
        .replace(/^_+|_+$/g, "") || "survey";

    res.setHeader("Content-Type", "text/csv; charset=utf-8");
    res.setHeader(
      "Content-Disposition",
      `attachment; filename="${safeName}_results.csv"`
    );
    res.send(csv);
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: "Internal server error" });
  }
});

app.post("/api/admin-session", async (req, res) => {
  try {
    const authorization = req.get("authorization");
    const accessToken = authorization?.startsWith("Bearer ")
      ? authorization.slice("Bearer ".length)
      : null;

    if (!accessToken) {
      return res.status(401).json({ error: "Authentication required." });
    }

    // Verify the Supabase user.
    const { data, error } = await supabaseAuthClient.auth.getUser(accessToken);

    if (error || !data.user) {
      return res.status(401).json({ error: "Invalid session." });
    }

    // Verify administrator privileges.
    const { data: admin, error: adminError } = await supabaseServiceClient
      .from("admin_users")
      .select("user_id")
      .eq("user_id", data.user.id)
      .maybeSingle();

    if (adminError) {
      console.error(adminError);
      return res.status(500).json({ error: "Admin verification failed." });
    }

    if (!admin) {
      return res.status(403).json({ error: "Administrator access required." });
    }

    // Establish the administrator cookie.
    res.cookie("datapulse360-admin", accessToken, {
      httpOnly: true,
      secure: true,
      sameSite: "lax",
      path: "/",
      maxAge: 60 * 60 * 1000,
    });

    res.json({ success: true });
  } catch (error) {
    console.error("Admin session error:", error);
    res.status(500).json({ error: "Unable to establish admin session." });
  }
});

//Clears cookies
app.post("/api/admin-session/logout", (req, res) => {
  res.clearCookie("datapulse360-admin", {
    httpOnly: true,
    secure: true,
    sameSite: "lax",
    path: "/",
  });

  res.json({ success: true });
});

app.post("/submitSurvey/personal", async (req, res) => {
  try {
    const authorization = req.get("authorization");

    const accessToken = authorization?.startsWith("Bearer ")
      ? authorization.slice("Bearer ".length)
      : null;

    if (!accessToken) {
      return res.status(401).json({
        success: false,
        error: "Authentication required.",
      });
    }

    const { data, error } = await supabaseAuthClient.auth.getUser(accessToken);

    if (error || !data.user) {
      return res.status(401).json({
        success: false,
        error: "Invalid session.",
      });
    }

    const user = data.user;

    const { surveyID, responses } = req.body;
    if (
      !surveyID ||
      !responses ||
      typeof responses !== "object" ||
      Array.isArray(responses)
    ) {
      return res.status(400).json({
        success: false,
        error: "Invalid survey submission.",
      });
    }

    const { data: assignment, error: assignmentError } =
      await supabaseServiceClient
        .from("user_surveys")
        .select("survey_id")
        .eq("user_id", user.id)
        .eq("survey_id", surveyID)
        .maybeSingle();

    if (assignmentError || !assignment) {
      return res.status(403).json({
        success: false,
        error: "You have not been assigned this survey.",
      });
    }

    const { data: survey, error: fetchError } = await supabaseServiceClient
      .from("surveys")
      .select("*")
      .eq("survey_id", surveyID)
      .single();

    if (fetchError || !survey) {
      return res.status(404).json({
        success: false,
        error: "Survey not found.",
      });
    }

    const questions = survey.questions || [];

    if (Object.keys(responses).length !== questions.length) {
      return res.status(400).json({
        success: false,
        error: "Please answer every question.",
      });
    }

    for (let i = 0; i < questions.length; i++) {
      const answer = Number(responses[`question_${i + 1}`]);
      const maxOption = Number(questions[i].numberOfOptions);

      if (!Number.isInteger(answer) || answer < 1 || answer > maxOption) {
        return res.status(400).json({
          success: false,
          error: `Invalid answer for question ${i + 1}.`,
        });
      }
    }

    const cleanResponses = {};
    for (let i = 0; i < questions.length; i++) {
      cleanResponses[`question_${i + 1}`] = Number(
        responses[`question_${i + 1}`]
      );
    }

    const { data: result, error: submitError } =
      await supabaseServiceClient.rpc("submit_personal_survey", {
        p_survey_id: surveyID,
        p_user_id: user.id,
        p_responses: cleanResponses,
      });

    if (submitError) {
      throw submitError;
    }

    if (result === "already_answered") {
      return res.status(409).json({
        success: false,
        error: "You may only complete this survey once.",
      });
    }

    if (result !== "ok") {
      return res.status(404).json({
        success: false,
        error: "Survey not found.",
      });
    }

    res.json({
      success: true,
      message: "Survey submitted successfully.",
    });
  } catch (error) {
    console.error("Error submitting survey:", error);
    return res.status(500).json({
      success: false,
      error: "Failed to submit survey.",
    });
  }
});

app.post("/submitSurvey/peer", async (req, res) => {
  try {
    const authorization = req.get("authorization");

    const accessToken = authorization?.startsWith("Bearer ")
      ? authorization.slice("Bearer ".length)
      : null;

    if (!accessToken) {
      return res.status(401).json({
        success: false,
        error: "Authentication required.",
      });
    }

    const { data, error } = await supabaseAuthClient.auth.getUser(accessToken);

    if (error || !data.user) {
      return res.status(401).json({
        success: false,
        error: "Invalid session.",
      });
    }

    const user = data.user;

    const { surveyID, responses } = req.body;

    //Validation for surveyID and responses
    if (
      !surveyID ||
      !responses ||
      typeof responses !== "object" ||
      Array.isArray(responses)
    ) {
      return res.status(400).json({
        success: false,
        error: "Invalid survey submission.",
      });
    }

    const { data: surveyResponse, error: fetchError } =
      await supabaseServiceClient
        .from("survey_responses")
        .select("*")
        .eq("SurveyID", surveyID)
        .contains("Invitees", JSON.stringify([user.id]))
        .single();

    if (fetchError || !surveyResponse) {
      return res.status(404).json({
        success: false,
        error: "You have not been invited to this survey or it does not exist.",
      });
    }

    const inviteesWhoAnswered = surveyResponse.InviteesWhoHaveAnswered || [];

    if (inviteesWhoAnswered.includes(user.id)) {
      return res.status(409).json({
        success: false,
        error: "You have already submitted your peer responses.",
      });
    }
    const { data: peerSurvey, error: peerSurveyError } =
      await supabaseServiceClient
        .from("surveys")
        .select("questions")
        .eq("survey_id", surveyID)
        .single();

    if (peerSurveyError || !peerSurvey) {
      return res
        .status(404)
        .json({ success: false, error: "Survey not found." });
    }

    const questions = peerSurvey.questions || [];

    if (Object.keys(responses).length !== questions.length) {
      return res
        .status(400)
        .json({ success: false, error: "Please answer every question." });
    }

    const cleanResponses = {};
    for (let i = 0; i < questions.length; i++) {
      const answer = Number(responses[`question_${i + 1}`]);
      const maxOption = Number(questions[i].numberOfOptions);

      if (!Number.isInteger(answer) || answer < 1 || answer > maxOption) {
        return res.status(400).json({
          success: false,
          error: `Invalid answer for question ${i + 1}.`,
        });
      }
      cleanResponses[`question_${i + 1}`] = answer;
    }
    const { data: result, error: submitError } =
      await supabaseServiceClient.rpc("submit_peer_survey", {
        p_survey_id: surveyID,
        p_user_id: user.id,
        p_responses: cleanResponses,
      });

    if (submitError) {
      throw submitError;
    }

    if (result === "already_answered") {
      return res.status(409).json({
        success: false,
        error: "You have already submitted your peer responses.",
      });
    }

    if (result !== "ok") {
      return res.status(404).json({
        success: false,
        error: "You have not been invited to this survey or it does not exist.",
      });
    }

    return res.json({
      success: true,
      message: "Peer survey submitted successfully.",
    });
  } catch (error) {
    console.error("Error submitting survey:", error);
    return res.status(500).json({
      success: false,
      error: "Failed to submit survey.",
    });
  }
});

app.post("/submitSurvey/guest", async (req, res) => {
  try {
    const { surveyID, inviteCode, responses } = req.body;

    //Validation for surveyID and responses
    if (
      !surveyID ||
      !inviteCode ||
      !responses ||
      typeof responses !== "object" ||
      Array.isArray(responses)
    ) {
      return res.status(400).json({
        success: false,
        error: "Invalid survey submission.",
      });
    }

    const { data: surveyResponse, error: surveyResponseError } =
      await supabaseServiceClient
        .from("survey_responses")
        .select("SurveyID, OriginalUserID, AggregateInviteeAnswers, InviteCode")
        .contains("InviteCode", JSON.stringify([inviteCode]))
        .eq("SurveyID", surveyID)
        .single();

    if (surveyResponseError || !surveyResponse) {
      return res.status(404).json({
        success: false,
        error: "Invalid survey invitation.",
      });
    }

    const { data: peerSurvey, error: peerSurveyError } =
      await supabaseServiceClient
        .from("surveys")
        .select("questions")
        .eq("survey_id", surveyID)
        .single();

    if (peerSurveyError || !peerSurvey) {
      return res
        .status(404)
        .json({ success: false, error: "Survey not found." });
    }

    const questions = peerSurvey.questions || [];

    if (Object.keys(responses).length !== questions.length) {
      return res
        .status(400)
        .json({ success: false, error: "Please answer every question." });
    }

    const cleanResponses = {};
    for (let i = 0; i < questions.length; i++) {
      const answer = Number(responses[`question_${i + 1}`]);
      const maxOption = Number(questions[i].numberOfOptions);

      if (!Number.isInteger(answer) || answer < 1 || answer > maxOption) {
        return res.status(400).json({
          success: false,
          error: `Invalid answer for question ${i + 1}.`,
        });
      }
      cleanResponses[`question_${i + 1}`] = answer;
    }

    const { data: result, error: submitError } =
      await supabaseServiceClient.rpc("submit_guest_survey", {
        p_survey_id: surveyID,
        p_invite_code: inviteCode,
        p_responses: cleanResponses,
      });

    if (submitError) {
      throw submitError;
    }

    if (result !== "ok") {
      return res.status(404).json({
        success: false,
        error: "Invalid survey invitation.",
      });
    }

    return res.json({
      success: true,
      message: "Guest survey submitted successfully.",
    });
  } catch (error) {
    console.error("Error submitting survey:", error);
    return res.status(500).json({
      success: false,
      error: "Failed to submit survey.",
    });
  }
});

app.post("/saveSurvey", requireAdmin, async (req, res) => {
  try {
    const questions = req.body.questions;
    const surveyName = req.body.surveyName?.trim();

    if (!surveyName) {
      return res.status(400).json({
        success: false,
        message: "Survey name is required.",
      });
    }

    if (!Array.isArray(questions)) {
      return res.status(400).json({
        success: false,
        message: "Questions must be an array.",
      });
    }

    const surveyID = generateSurveyID();

    const { error } = await supabaseServiceClient.from("surveys").insert({
      survey_id: surveyID,
      title: surveyName,
      questions: questions,
    });

    if (error) {
      console.error("Supabase insert error:", error.message);
      return res.status(500).json({
        success: false,
        message: "Failed to save survey.",
      });
    }

    res.json({
      success: true,
      message: "Survey saved successfully.",
      surveyName: surveyName,
      surveyID: surveyID,
    });
  } catch (error) {
    console.error("Error saving survey:", error);

    res.status(500).json({
      success: false,
      message: "Failed to save survey.",
    });
  }
});

app.post("/admin/delete", requireAdmin, async (req, res) => {
  try {
    const ID = req.body.surveyID;

    if (!ID) {
      return res.status(400).json({
        success: false,
        message: "Survey ID is required.",
      });
    }

    const { error: surveyResponsesError } = await supabaseServiceClient
      .from("survey_responses")
      .delete()
      .eq("SurveyID", ID)
      .select("SurveyID");

    if (surveyResponsesError) {
      console.error("Supabase deletion error:", surveyResponsesError.message);
      return res.status(500).json({
        success: false,
        message: "Failed to delete survey.",
      });
    }

    const { error: userSurveysError } = await supabaseServiceClient
      .from("user_surveys")
      .delete()
      .eq("survey_id", ID)
      .select("survey_id");

    if (userSurveysError) {
      console.error("Supabase deletion error:", userSurveysError.message);
      return res.status(500).json({
        success: false,
        message: "Failed to delete survey.",
      });
    }

    const { data, error: surveysError } = await supabaseServiceClient
      .from("surveys")
      .delete()
      .eq("survey_id", ID)
      .select("survey_id");

    if (surveysError) {
      console.error("Supabase deletion error:", surveysError.message);
      return res.status(500).json({
        success: false,
        message: "Failed to delete survey.",
      });
    }

    if (!data || data.length === 0) {
      return res.status(404).json({
        success: false,
        message: "Survey not found.",
      });
    }

    res.json({
      success: true,
      message: "Survey deleted successfully.",
    });
  } catch (error) {
    console.error("Error deleting survey:", error);

    res.status(500).json({
      success: false,
      message: "Failed to delete survey.",
    });
  }
});

app.get("/admin/loadSurveys", requireAdmin, async (req, res) => {
  try {
    const { data, error } = await supabaseServiceClient
      .from("surveys")
      .select("survey_id, title, questions");

    if (error) {
      console.error("Supabase error:", {
        message: error.message,
        details: error.details,
        hint: error.hint,
        code: error.code,
      });
      return res.status(500).json({
        message: "Failed to load surveys",
      });
    }

    res.json(data);
  } catch (error) {
    res.status(500).json({
      message: "Internal server error",
    });
  }
});

// ---------- Admin results (aggregate only; no individual identities) ----------
function emptyCounts(numberOfOptions) {
  const counts = {};
  for (let o = 1; o <= numberOfOptions; o++) counts[o] = 0;
  return counts;
}

function summarizeCounts(counts) {
  let total = 0;
  let sum = 0;
  for (const [answer, n] of Object.entries(counts)) {
    total += n;
    sum += Number(answer) * n;
  }
  return { counts, total, average: total ? sum / total : null };
}

function buildSurveyResults(survey, rows) {
  const questions = (survey.questions || []).map((q, i) => {
    const key = `question_${i + 1}`;
    const maxOption = Number(q.numberOfOptions) || 0;
    const selfCounts = emptyCounts(maxOption);
    const peerCounts = emptyCounts(maxOption);

    for (const row of rows) {
      const own = Number(row.OriginalUserAnswers?.[key]);
      if (Number.isInteger(own) && own >= 1 && own <= maxOption) {
        selfCounts[own]++;
      }
      const aggregate = row.AggregateInviteeAnswers?.[key] || {};
      for (const [answer, n] of Object.entries(aggregate)) {
        const a = Number(answer);
        if (Number.isInteger(a) && a >= 1 && a <= maxOption) {
          peerCounts[a] += Number(n) || 0;
        }
      }
    }

    return {
      number: i + 1,
      questionText: q.questionText,
      numberOfOptions: maxOption,
      self: summarizeCounts(selfCounts),
      peer: summarizeCounts(peerCounts),
    };
  });

  return {
    surveyID: survey.survey_id,
    title: survey.title,
    participants: rows.length,
    questions,
  };
}

// List of surveys with how many people have submitted
app.get("/admin/resultsData", requireAdmin, async (req, res) => {
  try {
    const { data: surveys, error: surveyError } = await supabaseServiceClient
      .from("surveys")
      .select("survey_id, title, questions");
    if (surveyError) throw surveyError;

    const { data: responses, error: responseError } =
      await supabaseServiceClient.from("survey_responses").select("SurveyID");
    if (responseError) throw responseError;

    const counts = {};
    for (const r of responses) {
      counts[r.SurveyID] = (counts[r.SurveyID] || 0) + 1;
    }

    res.json(
      surveys.map((s) => ({
        surveyID: s.survey_id,
        title: s.title,
        questionCount: (s.questions || []).length,
        participants: counts[s.survey_id] || 0,
      }))
    );
  } catch (error) {
    console.error("Admin results list error:", error);
    res.status(500).json({ message: "Failed to load results." });
  }
});

async function loadSurveyResults(surveyID) {
  const { data: survey, error: surveyError } = await supabaseServiceClient
    .from("surveys")
    .select("survey_id, title, questions")
    .eq("survey_id", surveyID)
    .maybeSingle();
  if (surveyError) throw surveyError;
  if (!survey) return null;

  const { data: rows, error: rowsError } = await supabaseServiceClient
    .from("survey_responses")
    .select("OriginalUserAnswers, AggregateInviteeAnswers")
    .eq("SurveyID", surveyID);
  if (rowsError) throw rowsError;

  return buildSurveyResults(survey, rows);
}

app.get("/admin/resultsData/:surveyID", requireAdmin, async (req, res) => {
  try {
    const results = await loadSurveyResults(req.params.surveyID);
    if (!results) return res.status(404).json({ message: "Survey not found." });
    res.json(results);
  } catch (error) {
    console.error("Admin results error:", error);
    res.status(500).json({ message: "Failed to load results." });
  }
});

app.get("/admin/resultsData/:surveyID/csv", requireAdmin, async (req, res) => {
  try {
    const results = await loadSurveyResults(req.params.surveyID);
    if (!results) return res.status(404).json({ message: "Survey not found." });

    // One row per question per answer option
    const rows = [
      [
        "Survey",
        "Question #",
        "Question",
        "Answer",
        "Self Count",
        "Peer Count",
      ],
    ];
    for (const q of results.questions) {
      for (const answer of Object.keys(q.self.counts)) {
        rows.push([
          results.title,
          q.number,
          q.questionText,
          answer,
          q.self.counts[answer],
          q.peer.counts[answer],
        ]);
      }
    }

    const csv =
      "\uFEFF" + rows.map((r) => r.map(csvCell).join(",")).join("\r\n");
    const safeName =
      (results.title || "survey")
        .replace(/[^a-z0-9]+/gi, "_")
        .replace(/^_+|_+$/g, "") || "survey";

    res.setHeader("Content-Type", "text/csv; charset=utf-8");
    res.setHeader(
      "Content-Disposition",
      `attachment; filename="${safeName}_admin_results.csv"`
    );
    res.send(csv);
  } catch (error) {
    console.error("Admin results CSV error:", error);
    res.status(500).json({ message: "Failed to export results." });
  }
});

app.get("/user/loadSurveys1", async (req, res) => {
  try {
    const authorization = req.get("authorization");

    const accessToken = authorization?.startsWith("Bearer ")
      ? authorization.slice("Bearer ".length)
      : null;

    if (!accessToken) {
      return res.status(401).json({ error: "Authentication required." });
    }
    const { data: authData, error: authError } =
      await supabaseAuthClient.auth.getUser(accessToken);

    if (authError || !authData.user) {
      return res.status(401).json({ error: "Invalid session." });
    }

    const user = authData.user;

    const { data: SurveyList, error: surveyListError } =
      await supabaseServiceClient
        .from("user_surveys")
        .select("survey_id, POV")
        .eq("user_id", user.id);

    if (surveyListError) {
      console.error("Supabase error:", {
        message: surveyListError.message,
        details: surveyListError.details,
        hint: surveyListError.hint,
        code: surveyListError.code,
      });
      return res.status(500).json({
        message: "Failed to load surveys",
      });
    }

    const surveyIDs = SurveyList.map((survey) => survey.survey_id);
    if (surveyIDs.length === 0) {
      return res.json([]);
    }
    const { data, error: surveyError } = await supabaseServiceClient
      .from("surveys")
      .select("survey_id, title, questions, Already_Answered")
      .in("survey_id", surveyIDs);

    if (surveyError) {
      console.error("Supabase error:", {
        message: surveyError.message,
        details: surveyError.details,
        hint: surveyError.hint,
        code: surveyError.code,
      });
      return res.status(500).json({
        message: "Failed to load surveys",
      });
    }

    const { data: inviteCodes, error: inviteCodesError } =
      await supabaseServiceClient
        .from("survey_responses")
        .select("SurveyID, InviteCode")
        .eq("OriginalUserID", user.id)
        .in("SurveyID", surveyIDs);

    if (inviteCodesError) {
      console.error("Supabase error:", inviteCodesError.message);
      return res.status(500).json({
        message: "Failed to load survey invite codes",
      });
    }

    const inviteCodesBySurvey = {};
    (inviteCodes || []).forEach((row) => {
      inviteCodesBySurvey[row.SurveyID] = Array.isArray(row.InviteCode)
        ? row.InviteCode
        : [];
    });

    const surveysData = data.map((survey) => ({
      survey_id: survey.survey_id,
      title: survey.title,
      questions: survey.questions,
      alreadyAnswered: Array.isArray(survey.Already_Answered)
        ? survey.Already_Answered.includes(user.id)
        : false,
      inviteCodes: inviteCodesBySurvey[survey.survey_id] || [],
    }));
    res.json(surveysData);
  } catch (error) {
    res.status(500).json({
      message: "Internal server error",
    });
  }
});

app.get("/user/loadSurveys2", async (req, res) => {
  try {
    const authorization = req.get("authorization");

    const accessToken = authorization?.startsWith("Bearer ")
      ? authorization.slice("Bearer ".length)
      : null;

    if (!accessToken) {
      return res.status(401).json({ error: "Authentication required." });
    }
    const { data: authData, error: authError } =
      await supabaseAuthClient.auth.getUser(accessToken);

    if (authError || !authData.user) {
      return res.status(401).json({ error: "Invalid session." });
    }

    const user = authData.user;

    const { data: InvitedSurveys, error: invitedError } =
      await supabaseServiceClient
        .from("survey_responses")
        .select("SurveyID, OriginalUserID, InviteesWhoHaveAnswered")
        .contains("Invitees", JSON.stringify([user.id]));

    if (invitedError) {
      console.error("Supabase error:", {
        message: invitedError.message,
        details: invitedError.details,
        hint: invitedError.hint,
        code: invitedError.code,
      });
      return res.status(500).json({
        message: "Failed to load surveys",
      });
    }

    if (InvitedSurveys.length === 0) {
      return res.json([]);
    }

    const surveyInviters = await Promise.all(
      InvitedSurveys.map(async (survey) => {
        const { data: inviter, error: inviterError } =
          await supabaseServiceClient.auth.admin.getUserById(
            survey.OriginalUserID
          );

        return {
          surveyID: survey.SurveyID,
          alreadyAnswered: (survey.InviteesWhoHaveAnswered || []).includes(
            user.id
          ),
          inviterEmail:
            inviterError || !inviter?.user
              ? "Unknown user"
              : inviter.user.email,
        };
      })
    );

    const { data, error: surveyError } = await supabaseServiceClient
      .from("surveys")
      .select("survey_id, title, questions")
      .in(
        "survey_id",
        surveyInviters.map((s) => s.surveyID)
      );

    if (surveyError) {
      console.error("Supabase error:", {
        message: surveyError.message,
        details: surveyError.details,
        hint: surveyError.hint,
        code: surveyError.code,
      });
      return res.status(500).json({
        message: "Failed to load surveys",
      });
    }

    const surveysWithInviters = data.map((survey) => {
      const inviter = surveyInviters.find(
        (s) => s.surveyID === survey.survey_id
      );

      return {
        ...survey,
        inviterEmail: inviter?.inviterEmail,
        alreadyAnswered: inviter?.alreadyAnswered === true,
      };
    });

    res.json(surveysWithInviters);
  } catch (error) {
    console.error("Unexpected error loading surveys:", error);
    res.status(500).json({
      message: "Internal server error",
    });
  }
});

app.post("/admin/invite", requireAdmin, async (req, res) => {
  const authorization = req.get("authorization");

  const accessToken = authorization?.startsWith("Bearer ")
    ? authorization.slice("Bearer ".length)
    : null;

  if (!accessToken) {
    return res.status(401).json({ error: "Authentication required." });
  }
  const { data, error } = await supabaseAuthClient.auth.getUser(accessToken);

  if (error || !data.user) {
    return res.status(401).json({ error: "Invalid session." });
  }

  const user = data.user;

  const { surveyID, email } = req.body;
  if (!surveyID || typeof email !== "string" || !email.trim()) {
    return res.status(400).json({ error: "Missing surveyID or email" });
  }

  let recipientID;
  try {
    recipientID = await findUserIDByEmail(email);
  } catch (lookupError) {
    console.error("Supabase error:", lookupError.message);
    return res.status(500).json({ error: "Failed to look up user." });
  }
  if (!recipientID) {
    return res.status(404).json({ error: "Recipient not found" });
  }

  const { data: surveys, error: userIDError } = await supabaseServiceClient
    .from("surveys")
    .select("invited")
    .eq("survey_id", surveyID)
    .single();

  if (userIDError) {
    return res.status(500).json({ error: "Failed to retrieve user ID list" });
  }

  const invitedUsers = surveys.invited ?? [];

  if (invitedUsers.includes(recipientID)) {
    return res.status(409).json({ error: "Cannot invite a user twice" });
  }

  const { error: surveyResponseError } = await supabaseServiceClient
    .from("user_surveys")
    .insert({
      user_id: recipientID,
      survey_id: surveyID,
    });
  if (surveyResponseError) {
    console.error("Supabase error:", surveyResponseError.message);
    return res.status(500).json({
      error: "Failed to send invitation",
    });
  }

  const updatedInvited = [...invitedUsers, recipientID];

  const { error: updateError } = await supabaseServiceClient
    .from("surveys")
    .update({
      invited: updatedInvited,
    })
    .eq("survey_id", surveyID);
  if (updateError) {
    console.error("Supabase error:", updateError.message);
    return res.status(500).json({
      error: "Failed to invite user",
    });
  }

  return res.json({
    success: true,
    message: "Invitation sent successfully.",
  });
});

app.post("/user/invite", async (req, res) => {
  try {
    const authorization = req.get("authorization");
    const accessToken = authorization?.startsWith("Bearer ")
      ? authorization.slice("Bearer ".length)
      : null;

    if (!accessToken) {
      return res.status(401).json({ error: "Authentication required." });
    }
    const { data, error } = await supabaseAuthClient.auth.getUser(accessToken);

    if (error || !data.user) {
      return res.status(401).json({ error: "Invalid session." });
    }

    const user = data.user;

    const { surveyID, email } = req.body;
    if (!surveyID || typeof email !== "string" || !email.trim()) {
      return res.status(400).json({
        error: "Missing surveyID or email.",
      });
    }

    const recipientID = await findUserIDByEmail(email);
    if (!recipientID) {
      return res.status(404).json({ error: "Recipient not found" });
    }

    if (recipientID === user.id) {
      return res.status(400).json({ error: "Cannot invite yourself" });
    }

    const { data: surveyResponse, error: fetchError } =
      await supabaseServiceClient
        .from("survey_responses")
        .select("Invitees")
        .eq("SurveyID", surveyID)
        .eq("OriginalUserID", user.id)
        .single();

    if (fetchError) {
      if (fetchError.code === "PGRST116") {
        return res.status(400).json({
          error: "Please submit your own survey before inviting participants.",
        });
      }
      throw fetchError;
    }

    const invitees = surveyResponse?.Invitees || [];
    if (invitees.includes(recipientID)) {
      return res.status(400).json({ error: "Recipient already invited" });
    }

    invitees.push(recipientID);

    const { error: updateError } = await supabaseServiceClient
      .from("survey_responses")
      .update({ Invitees: invitees })
      .eq("SurveyID", surveyID)
      .eq("OriginalUserID", user.id);

    if (updateError) {
      throw updateError;
    }

    return res.json({
      success: true,
      message: "Invitation sent successfully.",
    });
  } catch (error) {
    console.error("Error inviting user:", error);
    return res.status(500).json({ error: "Failed to invite user" });
  }
});

app.post("/user/loadInviteesTab", async (req, res) => {
  try {
    const authorization = req.get("authorization");
    const accessToken = authorization?.startsWith("Bearer ")
      ? authorization.slice("Bearer ".length)
      : null;

    if (!accessToken) {
      return res.status(401).json({ error: "Authentication required." });
    }
    const { data, error } = await supabaseAuthClient.auth.getUser(accessToken);

    if (error || !data.user) {
      return res.status(401).json({ error: "Invalid session." });
    }

    const user = data.user;
    const userId = user.id;

    const { data: surveys, error: surveyError } = await supabaseServiceClient
      .from("survey_responses")
      .select("SurveyID, Invitees, InviteesWhoHaveAnswered")
      .eq("OriginalUserID", userId);

    if (surveyError) {
      throw surveyError;
    }

    const { data: surveyDetails, error: detailsError } =
      await supabaseServiceClient.from("surveys").select("survey_id, title");

    if (detailsError) {
      throw detailsError;
    }

    const allInviteeIds = [
      ...new Set(
        surveys.flatMap((survey) => [
          ...(survey.Invitees || []),
          ...(survey.InviteesWhoHaveAnswered || []),
        ])
      ),
    ];

    const inviteeEmails = {};

    for (const inviteeId of allInviteeIds) {
      const { data, error } =
        await supabaseServiceClient.auth.admin.getUserById(inviteeId);

      inviteeEmails[inviteeId] =
        error || !data?.user ? "Unknown user" : data.user.email;
    }

    const minCompletedShowNames = 3;
    const processedSurveys = surveys.map((survey) => {
      const matchingSurvey = surveyDetails.find(
        (details) => details.survey_id === survey.SurveyID
      );

      const answered = survey.InviteesWhoHaveAnswered || [];
      const unanswered = survey.Invitees || [];
      const hidden = answered.length < minCompletedShowNames;
      return {
        title: matchingSurvey ? matchingSurvey.title : "Unknown Survey",
        hidden,
        completedCount: answered.length,
        inviteeCount: answered.length + unanswered.length,
        answeredList: hidden ? [] : answered.map((id) => inviteeEmails[id]),
        unansweredList: hidden ? [] : unanswered.map((id) => inviteeEmails[id]),
      };
    });
    return res.status(200).json(processedSurveys);
  } catch (error) {
    console.error("Error loading invitees tab:", error);
    return res.status(500).json({ error: "Unable to load invitees." });
  }
});

app.post("/admin/loadInviteesTab", requireAdmin, async (req, res) => {
  const authorization = req.get("authorization");

  const accessToken = authorization?.startsWith("Bearer ")
    ? authorization.slice("Bearer ".length)
    : null;

  if (!accessToken) {
    return res.status(401).json({ error: "Authentication required." });
  }
  const { data, error } = await supabaseAuthClient.auth.getUser(accessToken);

  if (error || !data.user) {
    return res.status(401).json({ error: "Invalid session." });
  }

  const { data: surveys, error: surveyError } = await supabaseServiceClient
    .from("surveys")
    .select("survey_id, title, Already_Answered, invited");
  if (surveyError)
    return res.status(500).json({ error: "Failed to load surveys" });

  const invitedBySurvey = {};
  const answeredBySurvey = {};

  for (const survey of surveys) {
    invitedBySurvey[survey.survey_id] = survey.invited ?? [];
    answeredBySurvey[survey.survey_id] = survey.Already_Answered ?? [];
  }

  const allUserIDs = new Set([
    ...Object.values(invitedBySurvey).flat(),
    ...Object.values(answeredBySurvey).flat(),
  ]);

  const emails = {};

  for (const id of allUserIDs) {
    const { data, error } = await supabaseServiceClient.auth.admin.getUserById(
      id
    );
    emails[id] = error ? id : data.user.email;
  }

  const result = surveys.map((s) => {
    return {
      surveyId: s.survey_id,
      title: s.title,
      answeredList: (answeredBySurvey[s.survey_id] ?? []).map(
        (id) => emails[id]
      ),
      unansweredList: (invitedBySurvey[s.survey_id] ?? [])
        .filter((id) => !(answeredBySurvey[s.survey_id] ?? []).includes(id))
        .map((id) => emails[id]),
    };
  });

  res.json(result);
});

app.post("/validateGuestSurveyCode", async (req, res) => {
  const inviteCode = req.body.surveyID?.trim();

  if (!inviteCode) {
    return res.status(400).json({
      success: false,
      message: "no survey code entered",
    });
  }

  const { data: survey, error } = await supabaseServiceClient
    .from("survey_responses")
    .select("SurveyID")
    .contains("InviteCode", JSON.stringify([inviteCode]))
    .maybeSingle();

  if (error) {
    console.error("Error Validating Invite Code", error.message);
    return res.status(500).json({
      success: false,
      message: "Error Validating Invite Code",
    });
  }

  if (!survey) {
    return res
      .status(404)
      .json({ success: false, message: "Invalid Survey Code." });
  }

  const { data: questions, error: questionsError } = await supabaseServiceClient
    .from("surveys")
    .select("survey_id, title, questions")
    .eq("survey_id", survey.SurveyID)
    .maybeSingle();

  if (questionsError) {
    console.error("Error retrieving survey questions:", questionsError.message);
    return res.status(500).json({
      success: false,
      message: "Error retrieving survey questions.",
    });
  }

  if (!questions) {
    return res.status(404).json({
      success: false,
      message: "Survey not found.",
    });
  }

  return res.json({
    success: true,
    surveyId: questions.survey_id,
    surveyName: questions.title,
    questions: questions.questions,
  });
});

app.post("/user/generateInviteCode", async (req, res) => {
  try {
    const authorization = req.get("authorization");

    const accessToken = authorization?.startsWith("Bearer ")
      ? authorization.slice("Bearer ".length)
      : null;

    if (!accessToken) {
      return res.status(401).json({ error: "Authentication required." });
    }
    const { data, error } = await supabaseAuthClient.auth.getUser(accessToken);

    if (error || !data.user) {
      return res.status(401).json({ error: "Invalid session." });
    }

    const user = data.user;
    const { surveyID } = req.body;

    if (!surveyID) {
      return res.status(400).json({ error: "Missing surveyID." });
    }

    const { data: surveyResponse, error: fetchError } =
      await supabaseServiceClient
        .from("survey_responses")
        .select("InviteCode")
        .eq("SurveyID", surveyID)
        .eq("OriginalUserID", user.id)
        .single();

    if (fetchError) {
      if (fetchError.code === "PGRST116") {
        return res.status(400).json({
          error:
            "Please submit your own survey before generating invite codes!",
        });
      }
      throw fetchError;
    }

    const existingCodes = Array.isArray(surveyResponse.InviteCode)
      ? surveyResponse.InviteCode
      : [];

    let newCode = null;
    for (let attempt = 0; attempt < 10; attempt++) {
      const candidate = crypto.randomBytes(4).toString("hex").toUpperCase();

      const { data: clash, error: clashError } = await supabaseServiceClient
        .from("survey_responses")
        .select("SurveyID")
        .contains("InviteCode", JSON.stringify([candidate]))
        .limit(1);

      if (clashError) {
        throw clashError;
      }

      if (clash.length === 0) {
        newCode = candidate;
        break;
      }
    }
    if (newCode === null) {
      return res.status(500).json({
        error: "Could not generate a unique invite code. Please try again.",
      });
    }

    const updatedCodes = [...existingCodes, newCode];
    const { error: updateError } = await supabaseServiceClient
      .from("survey_responses")
      .update({ InviteCode: updatedCodes })
      .eq("SurveyID", surveyID)
      .eq("OriginalUserID", user.id);

    if (updateError) {
      throw updateError;
    }

    return res.json({
      success: true,
      code: newCode,
      inviteCodes: updatedCodes,
    });
  } catch (error) {
    console.error("Error generating invite code:", error);
    return res.status(500).json({ error: "Failed to generate invite code" });
  }
});

app.post("/user/deleteInviteCode", async (req, res) => {
  try {
    const authorization = req.get("authorization");

    const accessToken = authorization?.startsWith("Bearer ")
      ? authorization.slice("Bearer ".length)
      : null;

    if (!accessToken) {
      return res.status(401).json({ error: "Authentication required." });
    }
    const { data, error } = await supabaseAuthClient.auth.getUser(accessToken);

    if (error || !data.user) {
      return res.status(401).json({ error: "Invalid session." });
    }

    const user = data.user;
    const { surveyID, code } = req.body;

    if (!surveyID || typeof code !== "string" || !code.trim()) {
      return res.status(400).json({ error: "Missing surveyID or code." });
    }

    // Only the survey's owner can see its row, so this also checks ownership.
    const { data: surveyResponse, error: fetchError } =
      await supabaseServiceClient
        .from("survey_responses")
        .select("InviteCode")
        .eq("SurveyID", surveyID)
        .eq("OriginalUserID", user.id)
        .single();

    if (fetchError) {
      if (fetchError.code === "PGRST116") {
        return res.status(404).json({ error: "Survey not found." });
      }
      throw fetchError;
    }

    const existingCodes = Array.isArray(surveyResponse.InviteCode)
      ? surveyResponse.InviteCode
      : [];

    if (!existingCodes.includes(code)) {
      return res.status(404).json({
        error: "That code no longer exists. It may have already been used.",
        inviteCodes: existingCodes,
      });
    }

    const updatedCodes = existingCodes.filter((existing) => existing !== code);
    const { error: updateError } = await supabaseServiceClient
      .from("survey_responses")
      .update({ InviteCode: updatedCodes })
      .eq("SurveyID", surveyID)
      .eq("OriginalUserID", user.id);

    if (updateError) {
      throw updateError;
    }

    return res.json({
      success: true,
      inviteCodes: updatedCodes,
    });
  } catch (error) {
    console.error("Error deleting invite code:", error);
    return res.status(500).json({ error: "Failed to delete invite code" });
  }
});

const port = process.env.PORT || 3000;
app.listen(port, () => {
  console.log(`Server running on port ${port}`);
});
