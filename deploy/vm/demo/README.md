# A public demo

Put a Claude Transcripts instance on the internet for anyone to look at, on a small cloud
VM. Visitors can browse and search six made-up sessions. They can't change anything.

> **Never load real sessions into it.** There is no login, so everything the instance
> holds is public.

What's here:

- `transcripts/`: six invented sessions across three invented projects, in Claude Code's
  own format.
- `Caddyfile`: HTTPS, plus an allowlist of the reads the web UI makes. Everything else
  gets a 403, including every write and `/api/couch`, which would show the CouchDB admin
  password's hash to anyone who asked.

## 1. Get a VM

Any Ubuntu LTS machine with a public IP address, amd64 or arm64. On amd64, 2 GB of memory
is enough. On arm64 the image is built on the machine, so start with 8 GB or more.

Point a DNS name at it, and open TCP ports 80 and 443 in the provider's firewall.

**Oracle Cloud's Always Free tier** works. Choose the `VM.Standard.A1.Flex` shape (Arm)
in your home region. Three things to know about it:

- Its Ubuntu images also block ports on the machine itself. Open them there too:

  ```bash
  sudo iptables -I INPUT -p tcp -m multiport --dports 80,443 -j ACCEPT
  sudo netfilter-persistent save
  ```

- Oracle [may reclaim an idle VM](https://docs.oracle.com/en-us/iaas/Content/FreeTier/freetier_topic-Always_Free_Resources.htm):
  one whose CPU, network and memory use all stay under 20% for 7 days. A quiet demo uses
  little of the first two, so after the build, resize the VM until memory use is above
  20% (`free -m`).
- The free AMD shape has 1 GB of memory, which is too little.

## 2. Install the instance

On the VM:

```bash
git clone https://github.com/vredchenko/claude-transcripts.git
cd claude-transcripts
sudo deploy/vm/setup.sh --user "$USER" --mode omnibus --claude-code none
```

Without Claude Code on the machine, nothing gets recorded there by accident. Every port
stays on the VM's loopback.

## 3. Load the made-up sessions

```bash
claude-transcripts backfill --dir deploy/vm/demo/transcripts --host demo
claude-transcripts reindex
```

`reindex` makes the conversations searchable now rather than within 15 minutes.

## 4. Open it to the public

```bash
sudo docker run -d --name demo-caddy --restart unless-stopped --network host \
  -e DEMO_HOST=demo.example.net \
  -v "$PWD/deploy/vm/demo/Caddyfile:/etc/caddy/Caddyfile:ro" -v demo-caddy:/data \
  caddy:2
```

Caddy gets a certificate for `DEMO_HOST` by itself. Open `https://demo.example.net/`.

Then check from another machine that the closed parts are closed. Both should print 403:

```bash
curl -s -o /dev/null -w '%{http_code}\n' https://demo.example.net/api/couch/_all_dbs
curl -s -o /dev/null -w '%{http_code}\n' -X POST https://demo.example.net/api/search/reindex
```

Some links in the web UI's menus lead to the closed parts, or to admin tools on the VM's
loopback. They don't work on the demo.

## Start again

The demo holds nothing worth keeping. To upgrade or reset it, delete the instance and
repeat steps 2 and 3:

```bash
sudo docker rm -f claude-transcripts && sudo docker volume rm ct-omnibus
```
