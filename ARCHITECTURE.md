# Architecture

One Next.js app serves the web pages, the MCP server and Genie, over one Postgres database. **The AI suggests, the code decides:** every rule that could hurt someone or cost money runs in code the model cannot skip.

## One set of tools

```mermaid
flowchart TB
  U[Person in the browser] --> C["/api/chat"]
  C --> T[Turn logic: yes, limits, preview]
  T --> L[Model]
  L -->|tool calls| T
  T -->|MCP client| M["/mcp handler"]
  X[Other AI clients] -->|bearer token| M
  M --> A[Argument clean-up] --> S[Services] --> D[(Postgres)]
  S --> R[Safety rules]
```

Genie is an ordinary MCP client. For each message it gets a short-lived token, talks to the same handler as everyone else, and the token is deleted afterwards. The handler runs in the same process, which saves a network hop. A rule fixed for Genie is therefore fixed for every client.

## What happens in one Genie turn

1. **Is this a clear yes to the preview in Genie's last message?** Code decides, from a fixed list of English and Hindi words. "Yes, but make it two" is not a clear yes. If it is one, code places the order and no model is called.
2. **Read limits.** Code takes "no peanuts", "under 300" and "in 30 minutes" from the message and stores them on the cart.
3. **Run the model.** It can search, change the cart and ask for a preview. It takes at most 8 steps and 50 seconds.
4. **Stop at a question.** Once a preview or an over-limit question is shown, the turn ends. Code writes the question, so a "yes" always answers something exact.

### Voice

Speech becomes text in the browser and is sent like any typed message, so every rule above applies unchanged. The microphone opens only on a tap, and Genie stops talking first so that it cannot hear itself. The spoken reply starts with any allergy warning and names the dishes, because a listener may not be looking at the preview.

### Ask or act

The prompt decides this, because it depends on meaning. If the message names something to search for, Genie acts and shows a preview, which is easy to change. If it names nothing, Genie asks one question. A wrong guess is cheap, because nothing is ordered without a yes.

## Why the confirmation id lives in code

`preview_order` checks the cart again and stores a hash of a random id, together with a hash of what was shown: dishes, prices, address and profile. `place_order` accepts only that id, once, within 10 minutes, and only if nothing has changed.

If confirmation were a line in the prompt, a confused or manipulated model could ignore it. Here, a model that skips the preview has no id to send. Genie's model never sees the id or the `place_order` tool at all.

Changing an order after the preview makes the old id useless. A person who sees ₹343, changes the quantity to 2 and then says yes to the old preview gets a new preview, not a surprise.

**Known limit:** for other MCP clients, the server can prove that a preview happened, but not that a person said yes. That depends on the client.

## Safety rules

| Risk | Defence in code |
|---|---|
| A dish with the user's allergen, or outside their diet | Refused when added, checked again at preview and at order |
| A client sends an argument the tool does not know, such as `exclude_peanut` | Understood when possible, and refused when it is about safety and unclear |
| Instructions hidden in restaurant data | Descriptions are never returned by a tool. Names that do not look like names are rejected on loading |
| Two orders from repeated or simultaneous calls | One order per cart, enforced by the database |
| A large order by mistake | A second confirmation above ₹2,000 or above the user's budget |
| The model raises the price limit to make a dish fit | Only a number the user typed, or their yes, can raise it |

Allergens come from the dataset's own listings. Fish and sesame are not in it, so Twiggy warns that it cannot check them.

## When something fails

- **A model call fails.** The same call goes to the second key or model. Tools that already ran are not repeated, so a dish is never added twice.
- **Every model fails.** Genie says that nothing was ordered. The pages, cart and MCP server do not need a model.
- **The connection drops during a reply.** The page asks the user to reload before trying again, because the order may have gone through.

## One eval failure, and what changed

"Something nice" should lead to a question. In the first live run, Genie picked a popular paneer dish instead. The prompt did say to ask, but only after a longer rule about acting, and the model read "nice" as something to search for.

The prompt now makes the model check first whether the message names anything to search for, and says that "nice" or "tasty" is not enough. The same conversation passed in both runs after that.

This one was fixed in the prompt because a wrong guess is harmless: nothing is ordered without a yes. When an instruction was not reliable enough, the fix moved into code. Genie kept answering "chicken biryani for two" in Hinglish after being told not to, so code now detects the language.

## Trade-offs

- **SQL without an ORM.** The rules rely on row locks and unique constraints, which are easier to review as SQL.
- **Order status comes from the clock**, so there is no background job to run or fail. Delivery is sped up to 7 minutes.
- **Delivery times start from the city centre**, not from the typed address, because there is no geocoding.
- **Tests use Postgres in memory.** They need no setup, and run the same SQL as production.
- **A small, fast model.** Code holds the rules, so the model only has to understand the request and pick a dish.
