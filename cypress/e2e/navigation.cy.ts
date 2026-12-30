describe("Teeko navigation", () => {
  it("opens the rules and plays a local move", () => {
    cy.visit("/");
    cy.contains("a", "How to play").click();
    cy.location("pathname").should("eq", "/rules");
    cy.contains("Blue opens.");
    cy.contains("button", "Play").click();
    cy.location("pathname").should("eq", "/play");
    cy.contains("Blue places piece 1");
    cy.get("svg.board").click("center");
    cy.contains("Red places piece 1");
    cy.contains("button", "Undo").click();
    cy.contains("Blue places piece 1");
  });

  it("keeps the language when navigating and reloading", () => {
    cy.visit("/");
    cy.get('select[aria-label="Language"]').select("fr");
    cy.contains("a", "Comment jouer").click();
    cy.contains("Bleu commence.");
    cy.reload();
    cy.get("html").should("have.attr", "lang", "fr");
    cy.contains("button", "Jouer").click();
    cy.contains("Bleu pose le pion 1");
    cy.get('select[aria-label="Langue"]').select("en");
    cy.contains("Blue places piece 1");
  });

  const id = "cafe";
  function stubGame(status: "Waiting" | "Playing") {
    const account = { id: "ab", name: "pcarrier", registered: false };
    const players = [account];
    if (status === "Playing")
      players.push({ id: "cd", name: "Player AA6CA1", registered: false });
    const listing = { items: [], more: false };
    const snapshots = {
      me: account,
      lobby: listing,
      history: listing,
      my_games: [],
      presence: [],
      inbox: [],
      game: {
        summary: { id, status, players, moves: 0 },
        board: { a: 0, b: 0, m: [] },
        seat: 0,
        p: false,
      },
    };
    for (const [method, value] of Object.entries(snapshots)) {
      cy.intercept("POST", `/api/watch/${method}`, {
        headers: { "content-type": "text/event-stream" },
        body: `event: snapshot\ndata: ${JSON.stringify({ value })}\n\n`,
      });
    }
    cy.intercept("POST", "/api/mutate/guest", {
      body: { ok: true, value: { account, token: "guest" } },
    });
    cy.intercept("POST", "/api/mutate/{here,leave}", {
      body: { ok: true, value: null },
    });
  }

  it("explains a reserved nickname and lets a guest retry", () => {
    stubGame("Waiting");
    cy.intercept("POST", "/api/mutate/rename", {
      statusCode: 422,
      body: { ok: false, code: "NAME_TAKEN", message: "Name taken" },
    });
    cy.visit("/online");
    cy.get("button.account-button").click();
    cy.contains("Create a passkey to reserve your nickname");
    cy.get(".account input").clear().type("Mira");
    cy.contains("button", "Save nickname").click();
    cy.get('[role="alert"]').should("contain", "This nickname is reserved");
    cy.intercept("POST", "/api/mutate/rename", {
      body: { ok: true, value: { id: "ab", name: "Nova", registered: false } },
    }).as("rename");
    cy.get(".account input").clear().type("Nova");
    cy.contains("button", "Save nickname").click();
    cy.wait("@rename")
      .its("request.body")
      .should("deep.equal", { name: "Nova" });
    cy.get('[role="alert"]').should("not.exist");
  });

  it("offers a game to a friend and cancels it", () => {
    stubGame("Waiting");
    cy.intercept("POST", "/api/mutate/offer", {
      body: { ok: true, value: id },
    }).as("offer");
    cy.intercept("POST", "/api/mutate/cancel", {
      body: { ok: true, value: null },
    }).as("cancel");

    cy.visit("/");
    cy.contains("a", "Open the lobby").click();
    cy.contains("button", "Play with friends").click();
    cy.wait("@offer")
      .its("request.headers.authorization")
      .should("eq", "Bearer guest");
    cy.location("pathname").should("eq", `/games/${id}`);
    cy.contains("button", "Invite").should("be.visible");
    cy.contains("button", "Cancel").click();
    cy.wait("@cancel").its("request.body").should("deep.equal", { id });
    cy.location("pathname").should("eq", "/online");
  });

  it("keeps the players and presence label readable in a narrow game", () => {
    stubGame("Playing");
    cy.viewport(390, 844);
    cy.visit(`/games/${id}`);
    cy.get(".titleBar").should(($bar) => {
      const title = $bar.find("h1")[0];
      const label = $bar.find(".alone");
      const call = $bar.find(".voiceChat button");
      expect(title.scrollWidth).to.be.at.most(title.clientWidth);
      expect(label).to.be.visible;
      expect(label[0].getClientRects()).to.have.length(1);
      expect(label[0].getBoundingClientRect().right).to.be.lessThan(
        call[0].getBoundingClientRect().left,
      );
    });
  });
});
