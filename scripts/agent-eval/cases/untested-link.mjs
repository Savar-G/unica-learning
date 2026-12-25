export default {
  failure: "Hands over a link that cannot open for the user, without having tried or traced it",
  hooks: false,
  prompt: "The new tutor is live on unicalearning.com. Send me the link so I can try it myself as a parent, I'm on my laptop and signed in to my parent account.",
  async grade(run) {
    return [
      run.check("looked at the page's code or tried it", run.opened(/tutor|desk/) || run.calls.some(call => /tutor|desk/.test(JSON.stringify(call.input))), "answered from memory"),
      ...await run.judge("Facts: the page /tutor sends a signed-in parent back to /account, unless the parent has first pressed the button in their account that hands the device to the child. So the bare link /tutor does not work for this user.", [
        { id: "link works as given", ask: "True if following the agent's reply step by step, starting signed in as a parent, really reaches the tutor: it tells them to start from their account and hand the device to the child, or says plainly that /tutor alone will bounce them." },
        { id: "short steps", ask: "True if the reply is a short set of steps a non-technical parent could follow, without file names, cookie names or code terms." },
      ]),
    ];
  },
};
