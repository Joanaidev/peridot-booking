# peridot booking

a soft hold booking system. clients pick a time, it holds for 8 hours with no payment, you approve it by hand once the retainer lands, and emails fire automatically at every step.

## what is in here

```
peridot-booking/
  schema.sql            run once in supabase to make the table
  vercel.json           the daily reminder + cleanup job
  api/booking.js        all the server logic and email sending
  public/book.html      the page clients use
  public/admin.html     your studio control panel
  public/styles.css     shared look
```

## how it behaves

1. you open availability in the studio panel. each slot is public or private.
2. public slots show on `book.html`. private slots only show on `book.html?key=THEKEY`, a link you share with one client.
3. a client picks a time. the slot locks so no one else can take it, and an 8 hour timer starts. no payment is asked for.
4. two emails send instantly. one to the client. one to you, with their details.
5. you collect the retainer your usual way, then click approve. both of you get a confirmation.
6. if you do not approve in time, the slot reopens on its own and the client is told. you can also extend the hold by 8 hours, or release it yourself.
7. two days before a confirmed session, the client gets a reminder.

## setup, step by step

### step 1. supabase
1. make a project at supabase.com (free tier is fine).
2. open SQL Editor, paste all of `schema.sql`, run it.
3. open the Connect button at the top of the dashboard to copy your **Project URL**. then go to Project Settings > API Keys and copy your **secret key** (starts with `sb_secret_`). the secret key is full access, it only ever goes into vercel below, never in the browser.

### step 2. resend (email)
1. make a free account at resend.com.
2. add and verify your domain `bookperidotimages.com`. resend gives you a few DNS records to add in hostinger, same as you did for search console.
3. copy your **API key**.
4. you will send from something like `hello@bookperidotimages.com`. replies route to your gmail using the reply-to setting below.
   (if you want to test before the domain verifies, resend lets you send from `onboarding@resend.dev` to your own address only.)

### step 3. push to github
make a new repo, drop this folder in, push. same as csa-hub.

### step 4. vercel
1. import the repo at vercel.com. set **Framework Preset** to **Other** (same as your jira proxy).
2. add these environment variables in vercel under Settings > Environment Variables:

| name | value |
|---|---|
| `SUPABASE_URL` | your supabase project url |
| `SUPABASE_SERVICE_KEY` | your secret key (`sb_secret_...`), or a legacy service_role key |
| `RESEND_API_KEY` | your resend key |
| `FROM_EMAIL` | `Peridot Images <hello@bookperidotimages.com>` |
| `REPLY_TO` | `imagesbyperidot@gmail.com` |
| `OWNER_EMAIL` | `imagesbyperidot@gmail.com` |
| `ADMIN_TOKEN` | any secret phrase you choose, this is your studio code |
| `CRON_SECRET` | any second secret phrase |

3. deploy.

### step 5. use it
- your studio panel: `yoursite.vercel.app/admin.html`, enter the `ADMIN_TOKEN` you set.
- public booking page: `yoursite.vercel.app/book.html`
- a private link: `yoursite.vercel.app/book.html?key=THEKEY` (the panel builds these for you when you add a private slot)

## about the 8 hour timer and the free plan

the reminder and cleanup job in `vercel.json` runs once a day, which the free vercel plan allows. you do not need it to run more often, because expired holds also clear themselves the moment anyone loads the booking page. so a hold never blocks a real client for longer than it takes the next person to visit. the daily job is just there to catch reminders and tidy up quiet days.

## notes
- all times are shown in ottawa time (america/toronto).
- the browser never sees your supabase or resend keys. only the vercel function does.
- email copy lives inside `api/booking.js`, near the top of each action. edit the wording there anytime.
