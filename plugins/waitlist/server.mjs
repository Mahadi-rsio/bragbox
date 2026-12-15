export default {
  migrations: {
    '001_create_waitlist': {
      async up(db) {
        await db.schema.createTable('nova_launch_waitlist')
          .addColumn('id', 'uuid', column => column.primaryKey())
          .addColumn('siteId', 'varchar(64)', column => column.notNull())
          .addColumn('email', 'varchar(254)', column => column.notNull())
          .addColumn('receivedAt', 'timestamptz', column => column.notNull())
          .addUniqueConstraint('nova_launch_waitlist_email', ['siteId', 'email']).execute()
      }
    }
  },

  register({ db, siteId, publicRoutes, adminRoutes }) {
    publicRoutes.post('/submit', async c => {
      const { email, website } = await c.req.parseBody()
      if (typeof email !== 'string' || email.length > 254 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
        return c.text('Enter a valid email address.', 400)
      }
      if (!website) {
        await db.insertInto('nova_launch_waitlist').values({
          id: crypto.randomUUID(), siteId, email: email.toLowerCase(), receivedAt: new Date()
        }).onConflict(conflict => conflict.columns(['siteId', 'email']).doNothing()).execute()
      }
      return c.html('<!doctype html><html lang="en"><title>You’re on the waitlist</title><main><h1>You’re on the waitlist</h1><p><a href="/">Return to the site</a></p></main></html>')
    })

    adminRoutes.get('/inbox', async c => c.json(await db.selectFrom('nova_launch_waitlist')
      .select(['id', 'email', 'receivedAt']).where('siteId', '=', siteId)
      .orderBy('receivedAt', 'desc').limit(50).execute()))
  }
}
