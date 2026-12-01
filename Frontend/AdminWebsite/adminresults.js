(() => {
  const surveySelect = document.getElementById("resultsSurveySelect");
  const exportButton = document.getElementById("resultsExportCsv");
  const statusText = document.getElementById("resultsStatus");
  const summaryDiv = document.getElementById("resultsSummary");
  const questionsDiv = document.getElementById("resultsQuestions");

  function setStatus(message) {
    statusText.textContent = message || "";
  }

  function clearResults() {
    summaryDiv.replaceChildren();
    questionsDiv.replaceChildren();
    exportButton.disabled = true;
  }

  function makeEl(tag, className, text) {
    const el = document.createElement(tag);
    if (className) el.className = className;
    if (text !== undefined) el.textContent = text;
    return el;
  }

  function formatAverage(stats) {
    return stats.average === null ? "No data" : stats.average.toFixed(2);
  }

  function statCard(label, value) {
    const card = makeEl("div", "resultsStatCard");
    card.appendChild(makeEl("div", "resultsStatValue", String(value)));
    card.appendChild(makeEl("div", "resultsStatLabel", label));
    return card;
  }

  // One column of horizontal bars (answer 1..N) for self or peer answers
  function distributionColumn(title, stats) {
    const column = makeEl("div", "resultsColumn");
    column.appendChild(makeEl("h4", "resultsColumnTitle", title));
    column.appendChild(
      makeEl(
        "p",
        "resultsColumnMeta",
        `${stats.total} response${
          stats.total === 1 ? "" : "s"
        } · average ${formatAverage(stats)}`
      )
    );

    const maxCount = Math.max(1, ...Object.values(stats.counts));
    for (const [answer, count] of Object.entries(stats.counts)) {
      const row = makeEl("div", "resultsBarRow");
      row.appendChild(makeEl("span", "resultsBarLabel", answer));

      const track = makeEl("div", "resultsBarTrack");
      const fill = makeEl("div", "resultsBarFill");
      fill.style.width = `${(count / maxCount) * 100}%`;
      track.appendChild(fill);
      row.appendChild(track);

      row.appendChild(
        makeEl(
          "span",
          "resultsBarCount",
          `${count} ${count === 1 ? "person" : "people"}`
        )
      );
      column.appendChild(row);
    }
    return column;
  }

  function renderResults(results) {
    clearResults();

    summaryDiv.appendChild(
      statCard("People who completed it", results.participants)
    );
    summaryDiv.appendChild(statCard("Questions", results.questions.length));

    if (results.participants === 0) {
      setStatus("No one has completed this survey yet.");
    } else {
      setStatus("");
    }

    for (const q of results.questions) {
      const card = makeEl("div", "resultsQuestionCard");
      card.appendChild(
        makeEl("h3", "resultsQuestionTitle", `Q${q.number}. ${q.questionText}`)
      );

      const columns = makeEl("div", "resultsColumns");
      columns.appendChild(distributionColumn("Self ratings", q.self));
      columns.appendChild(distributionColumn("Peer ratings", q.peer));
      card.appendChild(columns);

      questionsDiv.appendChild(card);
    }

    exportButton.disabled = false;
  }

  async function loadSurveyList() {
    try {
      const response = await fetch("/admin/resultsData");
      if (!response.ok) throw new Error("Failed to load surveys.");
      const surveys = await response.json();

      surveySelect.replaceChildren();
      const placeholder = makeEl(
        "option",
        "",
        surveys.length ? "Choose a survey..." : "No surveys available"
      );
      placeholder.value = "";
      surveySelect.appendChild(placeholder);

      for (const survey of surveys) {
        const option = makeEl(
          "option",
          "",
          `${survey.title || "Untitled survey"} (${
            survey.participants
          } completed)`
        );
        option.value = survey.surveyID;
        surveySelect.appendChild(option);
      }
    } catch (err) {
      surveySelect.replaceChildren();
      setStatus(
        "Could not load surveys. Make sure you are signed in as an administrator."
      );
    }
  }

  async function loadSurveyResults(surveyID) {
    clearResults();
    if (!surveyID) {
      setStatus("");
      return;
    }

    setStatus("Loading results...");
    try {
      const response = await fetch(
        `/admin/resultsData/${encodeURIComponent(surveyID)}`
      );
      if (!response.ok) throw new Error("Failed to load results.");
      renderResults(await response.json());
    } catch (err) {
      setStatus(err.message || "Failed to load results.");
    }
  }

  async function downloadCsv() {
    const surveyID = surveySelect.value;
    if (!surveyID) return;

    try {
      const response = await fetch(
        `/admin/resultsData/${encodeURIComponent(surveyID)}/csv`
      );
      if (!response.ok) throw new Error("Failed to export results.");

      const blob = await response.blob();
      const url = URL.createObjectURL(blob);
      const link = document.createElement("a");
      link.href = url;
      link.download = "survey-results.csv";
      link.click();
      URL.revokeObjectURL(url);
    } catch (err) {
      setStatus(err.message || "Failed to export results.");
    }
  }

  surveySelect.addEventListener("change", () =>
    loadSurveyResults(surveySelect.value)
  );
  exportButton.addEventListener("click", downloadCsv);
  document.addEventListener("DOMContentLoaded", loadSurveyList);
})();
