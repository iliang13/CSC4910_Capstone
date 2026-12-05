const main = document.getElementById("main");

main.style.display = "flex";
main.style.flexDirection = "column";
main.style.gap = "20px";

class surveyInviteeDiv {
  constructor(title, unansweredList, answeredList, hidden = false, completedCount = 0, inviteeCount = 0) {
    this.collapsed = false;

    this.mainDiv = document.createElement("div");
    this.mainDiv.classList.add("contentContainer");
    this.mainDiv.dataset.title = title;

    this.mainDiv.addEventListener("click", (clickEvent) => {
      if (clickEvent.target !== this.mainDiv && clickEvent.target !== this.nameLabel && clickEvent.target !== this.divider1) {
        return;
      }
      this.collapsed = !this.collapsed;

      this.completedLabel.style.display = this.collapsed ? "none" : "";
      this.completedDiv.style.display = this.collapsed ? "none" : "";
      this.uncompletedLabel.style.display = this.collapsed ? "none" : "";
      this.uncompletedDiv.style.display = this.collapsed ? "none" : "";
    });

    this.nameLabel = document.createElement("label");
    this.nameLabel.textContent = title;


    this.completedDiv = document.createElement("div")
    this.completedDiv.classList.add("surveyInviteeSubDiv");

    this.completedLabel = document.createElement("label");
    this.completedLabel.textContent = "Users Who Have Completed This Survey";


    this.uncompletedDiv = document.createElement("div")
    this.uncompletedDiv.classList.add("surveyInviteeSubDiv");

    this.uncompletedLabel = document.createElement("label");
    this.uncompletedLabel.textContent = "Users Who Have Not Completed This Survey";


    this.mainDiv.appendChild(this.nameLabel);

    this.divider1 = document.createElement("hr");
    this.mainDiv.appendChild(this.divider1);

    this.mainDiv.appendChild(this.completedLabel);
    this.mainDiv.appendChild(this.completedDiv);

    if (!hidden) {
      this.mainDiv.appendChild(this.uncompletedLabel);
      this.mainDiv.appendChild(this.uncompletedDiv);
    }
    
    if (hidden) {
      this.completedLabel.textContent = "Completion Status";
      let userLabel = document.createElement("label");
      userLabel.textContent = `${completedCount} of ${inviteeCount} invited people have completed this survey. Names are hidden until at least 3 people have completed it.`;
      this.completedDiv.appendChild(userLabel);
    } else if (answeredList.length === 0) {
      let userLabel = document.createElement("label");
      userLabel.textContent = "None";
      this.completedDiv.appendChild(userLabel);
    } else {
      for (let i = 0; i < answeredList.length; i++) {
        let userLabel = document.createElement("label");
        userLabel.textContent = answeredList[i];
        this.completedDiv.appendChild(userLabel);
      }
    }
    
    if (unansweredList.length === 0) {
      let userLabel = document.createElement("label");
      userLabel.textContent = "None";
      this.uncompletedDiv.appendChild(userLabel);
    } else {
      for (let i = 0; i < unansweredList.length; i++) {
        let userLabel = document.createElement("label");
        userLabel.textContent = unansweredList[i];

        this.uncompletedDiv.appendChild(userLabel);
      }
    }
  }
}

function createSurveyInviteeDiv(title, unansweredList, answeredList, hidden, completedCount, inviteeCount) {
    const inviteeDiv = new surveyInviteeDiv(title, unansweredList, answeredList, hidden, completedCount, inviteeCount);
    main.appendChild(inviteeDiv.mainDiv);
}

function showNoInvites() {
  const box = document.createElement("div");
  box.className = "emptyState";

  const icon = document.createElement("div");
  icon.className = "emptyStateIcon";
  icon.textContent = "📋";

  const h = document.createElement("h3");
  h.textContent = "No current invites";

  const p = document.createElement("p");
  p.textContent = "There are no invites to display.";

  box.append(icon, h, p);

  main.appendChild(box);
}

async function loadInvitesPage() {
  await supabaseReady;

  if (authSetupState !== "ready") return;

  const { data: { session }, error } = await supabaseClient.auth.getSession();
  if (error || !session) {
    alert("Please sign in to proceed.");
    return;
  }

  try {
    const response = await fetch("/user/loadInviteesTab", {
        method: "POST",
        headers: {
        "Authorization": `Bearer ${session.access_token}`
      }
    });

    if (!response.ok) {
      throw new Error("Failed to load invitees tab");
    }

    const surveys = await response.json();

    main.replaceChildren();

    if (!surveys.some((survey) => survey.inviteeCount > 0)) {
      showNoInvites();
      return;
    }

    surveys.forEach((survey) => {
      createSurveyInviteeDiv(survey.title, survey.unansweredList, survey.answeredList, survey.hidden, survey.completedCount, survey.inviteeCount);
    });

  } catch (error) {
    console.error("Error loading invitees tab:", error);
    main.textContent = "Unable to load invitees tab.";
  }
}

document.addEventListener("DOMContentLoaded", async () => {
    const loadingOverlay = document.getElementById("loadingOverlay");

    loadingOverlay.style.display = "flex";

    try {
        await loadInvitesPage();
    } finally {
        loadingOverlay.style.display = "none";
    }
});

