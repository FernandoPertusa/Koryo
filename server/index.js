require('dotenv').config();

const { App, ExpressReceiver } = require('@slack/bolt');
const pool = require('./db');

const receiver = new ExpressReceiver({
  signingSecret: process.env.SLACK_SIGNING_SECRET,
});

receiver.app.use(require('express').json());

receiver.app.use((req, res, next) => {
  res.header('Access-Control-Allow-Origin', '*');
  res.header('Access-Control-Allow-Headers', 'Content-Type, ngrok-skip-browser-warning');
  res.header('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
  if (req.method === 'OPTIONS') return res.sendStatus(200);
  next();
});

receiver.app.get('/health', (req, res) => {
  res.json({ status: 'ok' });
});

receiver.app.get('/api/users/sync', async (req, res) => {
  try {
    const result = await app.client.users.list({
      token: process.env.SLACK_BOT_TOKEN,
    });
    const users = result.members.filter(u => !u.is_bot && !u.deleted);
    for (const user of users) {
      await pool.query(
        `INSERT INTO users (id, slack_workspace_id, name, email)
         VALUES ($1, $2, $3, $4)
         ON CONFLICT (id) DO NOTHING`,
        [user.id, user.team_id, user.real_name, user.profile?.email]
      );
    }
    res.json({ synced: users.length });
  } catch (error) {
    console.error(error);
    res.status(500).json({ error: error.message });
  }
});

receiver.app.post('/api/surveys', async (req, res) => {
  try {
    const { title, questions } = req.body;
    const result = await pool.query(
      'INSERT INTO surveys (title, questions) VALUES ($1, $2) RETURNING id',
      [title, JSON.stringify(questions)]
    );
    res.json({ id: result.rows[0].id });
  } catch (error) {
    console.error(error);
    res.status(500).json({ error: error.message });
  }
});

receiver.app.post('/api/surveys/:id/send', async (req, res) => {
  try {
    const { id } = req.params;
    const { user_ids } = req.body;
    const surveyResult = await pool.query('SELECT * FROM surveys WHERE id = $1', [id]);
    if (surveyResult.rows.length === 0) {
      return res.status(404).json({ error: 'Encuesta no encontrada' });
    }
    const survey = surveyResult.rows[0];
    for (const userId of user_ids) {
      const blocks = [
        {
          type: 'section',
          text: {
            type: 'mrkdwn',
            text: `*${survey.title}*\nTu opinión es importante. Por favor responde estas preguntas:`,
          },
        },
        { type: 'divider' },
        ...survey.questions.map((q, i) => ({
          type: 'section',
          text: { type: 'mrkdwn', text: `*${i + 1}. ${q.text}*` },
          accessory: {
            type: 'static_select',
            action_id: `answer_${i}`,
            placeholder: { type: 'plain_text', text: 'Selecciona una opción' },
            options: [1, 2, 3, 4, 5].map(n => ({
              text: { type: 'plain_text', text: `${n}` },
              value: `${n}`,
            })),
          },
        })),
      ];
      await app.client.chat.postMessage({
        token: process.env.SLACK_BOT_TOKEN,
        channel: userId,
        text: survey.title,
        blocks,
      });
    }
    res.json({ sent: user_ids.length });
  } catch (error) {
    console.error(error);
    res.status(500).json({ error: error.message });
  }
});

receiver.app.get('/api/surveys/:id/results', async (req, res) => {
  try {
    const { id } = req.params;
    const surveyResult = await pool.query(
      'SELECT * FROM surveys WHERE id = $1',
      [id]
    );
    if (surveyResult.rows.length === 0) {
      return res.status(404).json({ error: 'Encuesta no encontrada' });
    }
    const survey = surveyResult.rows[0];
    const responsesResult = await pool.query(
      'SELECT answers FROM responses WHERE survey_id = $1',
      [id]
    );
    res.json({
      title: survey.title,
      questions: survey.questions,
      responses: responsesResult.rows,
    });
  } catch (error) {
    console.error(error);
    res.status(500).json({ error: error.message });
  }
});

const app = new App({
  token: process.env.SLACK_BOT_TOKEN,
  signingSecret: process.env.SLACK_SIGNING_SECRET,
  receiver,
});

app.action(/answer_\d+/, async ({ ack, body, action, client }) => {
  await ack();
  const userId = body.user.id;
  const actionId = action.action_id;
  const value = action.selected_option.value;

  // Leer el surveyId del título del mensaje original
  const messageText = body.message?.text || '';
  const surveyRes = await pool.query(
    'SELECT id, questions FROM surveys WHERE title = $1',
    [messageText]
  );
  if (surveyRes.rows.length === 0) return;
  const surveyId = surveyRes.rows[0].id;
  const totalQuestions = surveyRes.rows[0].questions.length;

  await pool.query(
    `INSERT INTO responses (survey_id, user_id, answers)
     VALUES ($1, $2, $3)`,
    [surveyId, userId, JSON.stringify({ [actionId]: value })]
  );

  const userResponses = await pool.query(
    'SELECT answers FROM responses WHERE survey_id = $1 AND user_id = $2',
    [surveyId, userId]
  );

  if (userResponses.rows.length === totalQuestions) {
    await client.chat.postMessage({
      channel: userId,
      text: '¡Gracias por tu feedback! 🎉 Tus respuestas han sido registradas.',
    });
  }

  console.log(`Respuesta guardada: ${userId} - survey ${surveyId} - ${actionId}: ${value}`);
});

receiver.app.get('/api/users', async (req, res) => {
  try {
    const result = await pool.query('SELECT * FROM users ORDER BY name');
    res.json({ users: result.rows });
  } catch (error) {
    console.error(error);
    res.status(500).json({ error: error.message });
  }
});

receiver.app.get('/api/surveys', async (req, res) => {
  try {
    const result = await pool.query('SELECT * FROM surveys ORDER BY created_at DESC');
    res.json({ surveys: result.rows });
  } catch (error) {
    console.error(error);
    res.status(500).json({ error: error.message });
  }
});

(async () => {
  try {
    await app.start(process.env.PORT || 3001);
    console.log('⚡️ Koryo bot corriendo en el puerto 3001');
  } catch (error) {
    console.error('Error al arrancar:', error.message);
  }
})();