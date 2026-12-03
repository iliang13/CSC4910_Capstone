const surveyBuilder = document.getElementById("surveyBuilder");
const surveyAccessDisplay = document.getElementById(
  "displaySurveyAccessButtons"
);

const firstPersonSurveys = document.getElementById("firstPersonSurveys");
const thirdPersonSurveys = document.getElementById("thirdPersonSurveys");

let currentSurveyID = null;

document.addEventListener("click", (event) => {
  const popups = document.querySelectorAll(".surveyPopup:popover-open");
  popups.forEach((popup) => {
    // Check whether the click was inside the popup
    if (popup.contains(event.target)) {
      return;
    }
    // Check whether the click was on a button that opens a popup
    if (event.target.closest(".inviteButton")) {
      return;
    }
    popup.hidePopover();
  });
});

async function loadSurveys() {
  await supabaseReady;

  if (authSetupState !== "ready") return;

  const {
    data: { session },
    error,
  } = await supabaseClient.auth.getSession();
  if (error || !session) {
    alert("Please sign in to proceed.");
    return;
  }
  try {
    const response = await fetch("/user/loadSurveys1", {
      headers: {
        Authorization: `Bearer ${session.access_token}`,
      },
    });

    if (!response.ok) {
      throw new Error("Failed to load surveys");
    }
    const surveys = await response.json();

    firstPersonSurveys
      .querySelectorAll(".SurveyAccessDiv")
      .forEach((div) => div.remove());

    thirdPersonSurveys
      .querySelectorAll(".SurveyAccessDiv")
      .forEach((div) => div.remove());

    surveys.forEach((survey) => {
      //title, ID, pov, answered, questionsList
      createSurveyAccessButton(
        survey.title,
        survey.survey_id,
        "0",
        survey.alreadyAnswered,
        survey.questions,
        null,
        survey.inviteCodes
      );
    });
  } catch (error) {
    console.error("Error loading surveys:", error);
    surveyAccessDisplay.textContent = "Unable to load surveys.";
  }
  try {
    const response = await fetch("/user/loadSurveys2", {
      headers: {
        Authorization: `Bearer ${session.access_token}`,
      },
    });

    if (!response.ok) {
      throw new Error("Failed to load surveys");
    }
    const surveys = await response.json();

    surveys.forEach((survey) => {
      //title, ID, pov, answered, questionsList
      createSurveyAccessButton(
        survey.title,
        survey.survey_id,
        "1",
        survey.alreadyAnswered === true,
        survey.questions,
        survey.inviterEmail
      );
    });
  } catch (error) {
    console.error("Error loading surveys:", error);
    surveyAccessDisplay.textContent = "Unable to load surveys.";
  }
}

function clearSurvey() {
  const questionsContainer = document.getElementById("questionsContainer");
  const surveyNameInput = document.getElementById("surveyNameInput");
  if (questionsContainer) questionsContainer.innerHTML = "";
  if (surveyNameInput) surveyNameInput.value = "";
  surveyBuilder?.classList.remove("active");
}

document.addEventListener("DOMContentLoaded", async () => {
  const loadingOverlay = document.getElementById("loadingOverlay");

  loadingOverlay.style.display = "flex";

  try {
    await loadSurveys();
  } finally {
    loadingOverlay.style.display = "none";
    updateSectionSummary(firstPersonSurveys);
    updateSectionSummary(thirdPersonSurveys);
  }
});

//Collapsing sections
const sectionEmptyText = {
  firstPersonSurveys: "No surveys are assigned to you yet.",
  thirdPersonSurveys:
    "When someone invites you to answer a survey about them, it will show up here.",
};

function toggleSection(section) {
  const collapsed = !section.classList.contains("collapsed");
  section.classList.toggle("collapsed", collapsed);
  section
    .querySelector(".sectionHead")
    .setAttribute("aria-expanded", String(!collapsed));
  section
    .querySelectorAll(".SurveyAccessDiv, .sectionEmpty")
    .forEach((el) => (el.hidden = collapsed));
}

[firstPersonSurveys, thirdPersonSurveys].forEach((section) => {
  const head = section.querySelector(".sectionHead");
  head.addEventListener("click", () => toggleSection(section));
  head.addEventListener("keydown", (event) => {
    if (event.key === "Enter" || event.key === " ") {
      event.preventDefault();
      toggleSection(section);
    }
  });
});

// "2 of 5 completed" with one tick per survey, plus an empty message.
function updateSectionSummary(section) {
  const cards = [...section.querySelectorAll(".SurveyAccessDiv")];
  const done = cards.filter((card) => card.dataset.answered === "true").length;
  const progress = section.querySelector(".sectionProgress");
  progress.replaceChildren();

  if (cards.length > 0) {
    const ticks = document.createElement("span");
    ticks.classList.add("progressTicks");
    ticks.setAttribute("aria-hidden", "true");
    cards.forEach((card) => {
      const tick = document.createElement("i");
      if (card.dataset.answered === "true") tick.classList.add("done");
      ticks.appendChild(tick);
    });
    const text = document.createElement("span");
    text.textContent = `${done} of ${cards.length} completed`;
    progress.append(ticks, text);
  }

  let empty = section.querySelector(".sectionEmpty");
  if (cards.length === 0) {
    if (!empty) {
      empty = document.createElement("p");
      empty.classList.add("sectionEmpty");
      empty.textContent = sectionEmptyText[section.id];
      section.appendChild(empty);
    }
    empty.hidden = section.classList.contains("collapsed");
  } else if (empty) {
    empty.remove();
  }
}
