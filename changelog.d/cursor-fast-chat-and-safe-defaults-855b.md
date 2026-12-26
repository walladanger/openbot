### Changed

- A plain reply leads with the answer, in one or two short paragraphs, and does not narrate before a tool call. The standing prompt and the tool list that load with every chat are smaller, so they fit an 8,192-token local context. Other tools load through tool search when the request needs them.
- A new Claude model starts at low effort when the model allows it. An unknown effort no longer becomes high.
- Pi sets a thinking level only when the saved effort is above low.
- Claude and Grok show answer text as it arrives.
- An Ollama model with no saved context window uses 8,192 tokens, so OpenCode does not assume 200,000.
- A new agent on Windows starts in Workspace only, with Computer Use off. A computer with no saved approval file asks before an action. Full access stays an opt-in. An agent that already has Full access keeps it.
- The minimal and concise channel reports no longer say to investigate fully. A saved channel keeps its current text until you choose the preset again.
- A generated agent profile asks for a short description, up to 800 characters.
