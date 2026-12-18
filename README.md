# Live quiz on AWS

**Ever wondered how to make your team sessions more interactive?** Talks and workshops go quiet. Ask "any questions?" and the room stares back. What helped me was a live quiz: put a QR code on the screen, everyone joins from their phone, and you run timed questions with a leaderboard. People lean in, they compete a little, and you learn straight away what landed.

This repository is that quiz. You moderate from one screen, with a timer on every question. The room answers from their phones, with no app and no sign-up. It runs serverless in your own AWS account, costs a few cents per session, and you can try it on your laptop first without an AWS account.

**Want to use it with your team?** Jump to [Run it for your own team](#run-it-for-your-own-team): clone, add your questions, deploy to your AWS account and present.

![The presenter screen: a question with a countdown timer and four colour-coded answers](docs/screenshots/05-question-timer.png)

## What you get

- **QR join.** Players scan the code on the screen, or type a 5-letter code, and pick a nickname. No accounts, no personal data.
- **You moderate, with a timer.** Each question has its own time limit. The answer is revealed when time runs out or when everyone has answered. Move on with →, Space or a presentation clicker.
- **Answer split and leaderboard.** After each question the room sees how many chose each answer, an optional one-line explanation, and the top 10. The game ends on a podium.
- **Scoring that rewards speed.** A correct answer earns 500 points, plus up to 500 more for answering quickly. You can mark a question as double points.
- **Surveys too.** Unscored 1–5 scale questions and free-text questions, with an anonymous report you can save as a PDF. It can compare a "before" and an "after" question.
- **Results.** Download a CSV with every score and answer.
- **Safe to lose a tab.** If the presenter tab closes, reopen it and click **Resume session**. You can also hand control to another device with a private link.

## How many people can join?

**Up to 30 players per session by default.** You can raise the limit to 100 when you deploy:

```bash
MAX_PLAYERS=60 ./deploy.sh
```

Every phone checks for updates every 1.5 seconds, so 30 players make about 20 small requests a second. That is light work for API Gateway, Lambda and DynamoDB. For much larger audiences, see [ideas for later](#ideas-for-later).

## Screenshots

| Presenter screen | Player's phone |
|---|---|
| ![Lobby with QR code and the players who joined](docs/screenshots/03-lobby-qr.png) | <img src="docs/screenshots/02-phone-nickname.png" alt="Phone: pick a nickname" width="220"> |
| ![A question with a countdown timer](docs/screenshots/05-question-timer.png) | <img src="docs/screenshots/06-phone-question.png" alt="Phone: answer buttons" width="220"> |
| ![The reveal: the correct answer, the split and an explanation](docs/screenshots/07-reveal.png) | <img src="docs/screenshots/08-phone-result.png" alt="Phone: correct, points and rank" width="220"> |
| ![Leaderboard after a question](docs/screenshots/09-leaderboard.png) | <img src="docs/screenshots/10-phone-rank.png" alt="Phone: running score and rank" width="220"> |

The final podium, and the anonymous survey report:

![Final results podium](docs/screenshots/11-podium.png)

<img src="docs/screenshots/12-survey-report.png" alt="Anonymous survey report with before and after confidence" width="640">

*The names, scores and survey answers in these screenshots come from a test run with made-up players.*

## Run it for your own team

Clone the repository, deploy it to your own AWS account, and run your own quizzes. Each deploy creates its own private copy: the data stays in your account, and nothing is shared with anyone else's deployment.

### Before you start

- **An AWS account,** and permission to create resources with CloudFormation in it: an IAM role, S3 buckets, a CloudFront distribution, a Lambda function, an API Gateway API and a DynamoDB table. An administrator profile works.
- **The AWS CLI (v2)**, signed in. Run `aws configure` (access keys) or `aws configure sso` (IAM Identity Center).
- **Git and a Bash shell.** On Windows, use Git Bash or WSL.
- **Node.js 20.6 or later,** but only to try it locally and to run the tests. Deploying doesn't need it.

**Using it at work?**

- **Pick the right account.** Deploy into an AWS account your organisation allows for this kind of tool, and follow its cloud and data policies.
- **Data:** the quiz collects only nicknames and answers. All of it stays in that account and is deleted after 14 days.
- **Network:** players' phones must be able to reach the `cloudfront.net` and `execute-api` addresses. The presenter page also loads its QR code library from `cdnjs.cloudflare.com`.

### Step 1: Get the code

```bash
git clone https://github.com/hvmathan/live-quiz-aws.git
cd live-quiz-aws
```

### Step 2 (optional): Try it on your laptop

This needs no AWS account and installs nothing.

```bash
npm run dev
```

- Open http://localhost:8787/host.html as the presenter, and pick a quiz.
- Open http://localhost:8787/ in another window, or a phone-sized browser window, as a player, and enter the code.

This runs the real Lambda handler from `api/`, with an in-memory table in place of DynamoDB (see `local/`). Nothing is sent to AWS, and the data is gone when you stop the server.

To let phones on the same Wi-Fi join, run `HOST=0.0.0.0 npm run dev`. Then open the presenter screen through your computer's network IP address, so the QR code points to it.

### Step 3: Add your questions

- **Write a quiz:** copy `api/quizzes/aws-basics.json` to a new file, such as `api/quizzes/team-quiz.json`. Give it its own `id` and `title`, and write your questions. All the fields are in [Write your own quiz](#write-your-own-quiz).
- **Hide a sample:** set `"enabled": false` on any sample quiz you don't want to show.

### Step 4: Deploy

Check which account you're signed in to, then deploy:

```bash
aws sts get-caller-identity          # the account the quiz will be created in
./deploy.sh                          # profile "default", region us-east-1, up to 30 players
```

Or choose your own profile, Region and player limit:

```bash
AWS_PROFILE=my-profile AWS_REGION=eu-west-1 MAX_PLAYERS=50 ./deploy.sh
```

The first deploy takes 5–10 minutes, because CloudFront takes a while to create. At the end, the script prints three addresses:

- **Presenter:** `https://<id>.cloudfront.net/host.html`
- **Players:** `https://<id>.cloudfront.net/`
- **API:** `https://<api-id>.execute-api.<region>.amazonaws.com`

Optionally, check the deployment with a full test game: `node test/e2e.mjs <API address> aws-basics`.

### Step 5: Run your session

1. Open the **presenter** link on the projector or shared screen, and pick a quiz. A QR code and a 5-letter code appear.
2. People scan the QR code, or open the players link and type the code, then pick a nickname.
3. Press **Start**. Each question runs on its timer.
4. Press →, Space or a presentation clicker to move on: reveal → leaderboard → next question → podium.
5. At the end, click **Download results (CSV)**. For a survey, open the anonymous report and save it as a PDF.

If the presenter tab closes, reopen the presenter link and click **Resume session**.

### Step 6: Update it, or remove it

- **Change questions:** edit the JSON files and run `./deploy.sh` again. It takes about a minute.
- **Delete everything** the quiz created in your account: run `./teardown.sh`.

## Architecture

![Architecture: browsers load the site from CloudFront and a private S3 bucket, and poll an API Gateway HTTP API backed by one Lambda function and one DynamoDB table](docs/architecture.png)

There are two paths:

- **The site.** CloudFront serves plain HTML, CSS and JavaScript from a private S3 bucket.
- **The game.** Every browser polls a JSON API on API Gateway, which runs one Lambda function. The function keeps each session in one DynamoDB partition.

One CloudFormation template (`infra/template.yaml`) creates all of it.

### The AWS services, in one line each

| Service | What it is for | What it does here |
|---------|----------------|-------------------|
| **Amazon S3** | Stores files ("objects") in buckets. | Holds the site's HTML, CSS and JavaScript. |
| **Amazon CloudFront** | A content delivery network (CDN): serves files from locations close to the user, over HTTPS. | The front door for the website. |
| **Amazon API Gateway** | A managed front door for APIs: takes HTTP requests and passes them to your code. | Receives every game request. |
| **AWS Lambda** | Runs your code when a request arrives, with no servers to manage. | All the game logic, in one function. |
| **Amazon DynamoDB** | A serverless NoSQL database that reads and writes by key in milliseconds. | Stores sessions, players and answers. |
| **AWS CloudFormation** | Infrastructure as code: describe your resources in a template, and AWS creates them. | Creates the whole app from one file. |
| **AWS IAM** | Decides who and what may do which actions on which resources. | Lets the Lambda use only its own table. |
| **Amazon CloudWatch Logs** | Collects logs from your services. | Where Lambda errors show up. |

### A few terms, quickly

- **Polling:** the browser asks the server "anything new?" on a timer. Here, every 1–1.5 seconds.
- **WebSocket:** a connection that stays open, so the server can push updates. This app doesn't need one at room scale.
- **CORS:** a browser rule. A page on one domain can't call an API on another domain unless the API allows it.
- **OAC (Origin Access Control):** lets only your CloudFront distribution read your private S3 bucket.
- **Conditional write:** a DynamoDB write that only succeeds if a condition is true. Here it ensures one answer per player per question, and that two clicks can't skip a question.
- **TTL (time to live):** DynamoDB deletes each item 14 days after it was written.

### How the game stays correct

- **The server owns the answers and the clock.** Players never receive the correct answer until the reveal. The server sends the time remaining, not a deadline, so phone clocks don't matter, and it checks the time limit on every answer.
- **One partition per session.** Keys are `pk = S#<code>`, with sort keys `META` (session state), `P#<player>` (nickname and score) and `A#<question>#<player>` (each answer). One query returns the whole game.
- **Conditional writes do the locking.** There are no locks and no extra services.

## Write your own quiz

Each quiz is a JSON file in `api/quizzes/`. Add a file, then run `./deploy.sh` (or restart `npm run dev`).

```json
{
  "id": "my-quiz",
  "order": 1,
  "title": "Friday team quiz",
  "questions": [
    {
      "type": "choice",
      "timeLimit": 20,
      "text": "Which service runs your code without servers?",
      "options": ["Amazon EC2", "AWS Lambda", "Amazon S3", "Amazon Route 53"],
      "answer": 1,
      "explain": "Shown after the reveal."
    }
  ]
}
```

| Field | Meaning |
|-------|---------|
| `type` | `choice` (2–5 options, scored), `scale` (1–5, not scored) or `text` (free text, not scored) |
| `answer` | For `choice`: the 0-based index of the correct option |
| `timeLimit` | Seconds for the question |
| `points` | Optional multiplier, for example `2` for double points |
| `explain` | Optional line shown after the reveal |
| `scaleLabels` | For `scale`: the two end labels, for example `["Not at all", "Very confident"]` |
| `kind` | Set to `"survey"` on the quiz to skip the leaderboard and enable the anonymous report |
| `compare` | On two `scale` questions: `"before"` and `"after"`, to show the shift in the report |
| `headline` | On one `scale` question: shown as a headline figure in the report |
| `enabled` | Set to `false` to hide a quiz without deleting it |

Three sample quizzes are included: `aws-basics.json` (a serverless warm-up), `icebreaker.json` (general knowledge) and `pulse.json` (an anonymous feedback survey).

## Tests

The end-to-end tests play a full game against a running API, locally or on AWS. They check joining, answering, the time and token rules, the reveal, the leaderboard, the CSV export and the survey report.

```bash
npm run dev                                   # in one terminal
npm run test:local                            # in another
node test/e2e.mjs https://<api-id>.execute-api.us-east-1.amazonaws.com aws-basics   # against AWS
```

## Cost

Everything is on demand, so an idle quiz costs close to nothing. A 10-minute quiz with 30 players makes about 12,600 API calls. My rough estimate at us-east-1 list prices is about 3 cents, before the free tier. Check the current AWS pricing pages for your Region.

## Privacy and security

- **No sign-up and no personal data.** Players are identified only by the nickname they type.
- **Presenter actions need a key.** Starting, revealing, moving on and exporting all need the session's secret presenter key, which only the presenter's browser holds.
- **Answers are checked on the server.** Each player gets a secret token, and each question accepts one answer per player within the time limit.
- **Data expires.** DynamoDB deletes all session data after 14 days.
- **The site bucket is private.** Only CloudFront can read it.
- **No secrets in the repository.** Your AWS credentials stay in your local AWS CLI profile.

## Ideas for later

- Return a state version, so the API can skip unchanged polls.
- Switch to API Gateway WebSocket APIs, or AWS AppSync Events, for audiences in the hundreds.
- Load quizzes from S3 or DynamoDB, so editing one doesn't need a deploy.
- Add a custom domain, with a free certificate from AWS Certificate Manager.

## Project layout

```
api/            Lambda handler (index.mjs) and quizzes/*.json
web/            Presenter, player and report pages: plain HTML, CSS and JavaScript
infra/          CloudFormation template
local/          Local server and in-memory DynamoDB stand-in for npm run dev
test/           End-to-end tests
docs/           Architecture diagram and screenshots
deploy.sh       Package, deploy and upload the site
teardown.sh     Delete everything
```

## License

MIT. See [LICENSE](LICENSE).
