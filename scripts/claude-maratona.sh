#!/usr/bin/env bash
set -u

RAIZ=$(cd "$(dirname "$(readlink -f "${BASH_SOURCE[0]}")")/.." && pwd)
DIR=${MARATONA_DIR:-$RAIZ/.superpowers/orquestracao}
PROG=$DIR/PROGRESSO.md
LOGS=$DIR/maratona
CLAUDE=${MARATONA_CLAUDE:-$HOME/.local/bin/claude}
LIMITE=${MARATONA_LIMITE:-80}
CORTE=${MARATONA_CORTE:-$((LIMITE + 12))}
MAX=${MARATONA_MAX:-30}
ESPERA_MAX=${MARATONA_ESPERA_MAX:-18000}
MARGEM=${MARATONA_MARGEM:-60}
PAUSA_ERRO=${MARATONA_PAUSA_ERRO:-60}
PERMISSAO=${MARATONA_PERMISSAO:-auto}
RE_LIMITE='usage limit|hit your [a-z0-9 -]*limit|rate[_ ]limit|out of usage|usage credits'

uso() {
  cat <<EOF
Uso: scripts/claude-maratona.sh [--help | --self-test]

Mantém um trabalho longo do Claude Code rodando, uma sessão headless por vez,
até $PROG ficar sem item "[ ]" ou ganhar a linha "MARATONA: FIM".

  - Contexto em ${LIMITE}%: a sessão recebe um aviso (hook PostToolUse) para gravar o
    estado no PROGRESSO.md e encerrar; em ${CORTE}% ela é interrompida. Sessão nova continua.
  - Limite de uso do plano: espera até o reset informado pelo Claude Code
    (no máximo ${ESPERA_MAX}s) e retoma a mesma sessão com --resume.
  - Linha "MARATONA: PARAR <motivo>" no PROGRESSO.md encerra (precisa de você).

Variáveis (padrão):
  MARATONA_MAX (30)            máximo de sessões
  MARATONA_LIMITE (80)         % do contexto para o aviso
  MARATONA_CORTE (LIMITE+12)   % do contexto para interromper
  MARATONA_JANELA              janela em tokens (200000; 1000000 se o modelo tem [1m])
  MARATONA_PERMISSAO (auto)    --permission-mode das sessões
  MARATONA_MODELO              --model das sessões (padrão: o da sua configuração)
  MARATONA_ESPERA_MAX (18000)  teto da espera pelo limite, em segundos
  MARATONA_CLAUDE              binário (padrão ~/.local/bin/claude)
  MARATONA_DIR                 pasta do PROGRESSO.md

Saída: 0 trabalho concluído, 2 acabou o máximo de sessões, 3 MARATONA: PARAR,
4 três falhas seguidas. Logs em $LOGS/.
EOF
}

log() { printf '[maratona %s] %s\n' "$(date +%H:%M:%S)" "$*"; }

acabou() {
  grep -q '^MARATONA: FIM' "$PROG" ||
    { grep -q '\[x\]' "$PROG" && ! grep -qE '^\s*([-*]|[0-9]+\.)\s+\[ \]' "$PROG"; }
}

reset_do_texto() {
  local t=${1,,} e
  if [[ $t =~ \|([0-9]{10}) ]]; then
    echo "${BASH_REMATCH[1]}"
  elif [[ $t =~ resets?\ (at\ )?([0-9]{1,2}(:[0-9]{2})?\ ?[ap]m|[0-9]{1,2}:[0-9]{2}) ]]; then
    e=$(date -d "${BASH_REMATCH[2]}" +%s 2>/dev/null) || return 1
    ((e <= $(date +%s))) && e=$((e + 86400))
    echo "$e"
  else
    return 1
  fi
}

aguarda_limite() {
  local agora s=$ESPERA_MAX
  agora=$(date +%s)
  [[ -n $1 ]] && s=$(($1 - agora + MARGEM))
  ((s > ESPERA_MAX)) && s=$ESPERA_MAX
  ((s < 1)) && s=1
  log "limite de uso: esperando ${s}s (até $(date -d "@$((agora + s))" '+%d/%m %H:%M'))"
  sleep "$s"
}

interrompe() {
  kill -TERM "$1" 2>/dev/null
  for _ in {1..50}; do
    kill -0 "$1" 2>/dev/null || return
    sleep 0.2
  done
  kill -KILL "$1" 2>/dev/null
}

FILTRO='fromjson? |
if .type == "system" and .subtype == "init" then "sid \(.session_id)", "modelo \(.model)"
elif .type == "assistant" and .parent_tool_use_id == null then
  (.message.usage // {} | "ctx \((.input_tokens // 0) + (.cache_read_input_tokens // 0) + (.cache_creation_input_tokens // 0) + (.output_tokens // 0))"),
  (.message.content[]? | select(.type == "text") | "txt \(.text | gsub("\\s+"; " ") | .[0:200])")
elif .type == "rate_limit_event" then
  (.rate_limit_info | select(.status == "rejected" and .resetsAt != null) | "reset \(.resetsAt | floor)")
elif .type == "result" then
  "fim \(if .is_error then 1 else 0 end) \((.result // .subtype // "") | tostring | gsub("\\s+"; " "))"
else empty end'

prompt_novo() {
  cat <<EOF
Você é a sessão principal de um trabalho longo, relançada pelo script scripts/claude-maratona.sh (sessão $1 de no máximo $MAX). Não há ninguém no terminal: não faça perguntas, decida e siga.

1. Leia primeiro $PROG: ele tem o pedido original, o que já foi feito e o log.
2. Confira \`git status\` e a branch atual: a sessão anterior pode ter parado no meio de um item.
3. Continue do primeiro item em aberto, seguindo as regras do pedido original.
4. A cada etapa concluída, atualize o PROGRESSO.md: marque [x] e acrescente uma linha no Log com o estado e o próximo passo.
5. Quando todo o trabalho estiver concluído, acrescente a linha \`MARATONA: FIM\` no PROGRESSO.md.
6. Se só o usuário puder destravar o trabalho, acrescente \`MARATONA: PARAR <motivo>\` no PROGRESSO.md e encerre.
EOF
}

sessao() {
  local n=$1 retoma=$2 bruto=$LOGS/sessao-$1.jsonl err=$LOGS/sessao-$1.err sinal=$LOGS/aviso-contexto.json
  local janela=${MARATONA_JANELA:-200000} cortado=0 erro=0 texto="" tipo resto prompt rc
  local args=(-p --output-format stream-json --verbose --permission-mode "$PERMISSAO"
    --settings "$(jq -cn --arg c "cat '$sinal' 2>/dev/null; true" \
      '{hooks: {PostToolUse: [{hooks: [{type: "command", command: $c}]}]}}')")
  [[ -n ${MARATONA_MODELO:-} ]] && args+=(--model "$MARATONA_MODELO")
  if [[ -n $retoma ]]; then
    args+=(--resume "$retoma")
    prompt="O limite de uso do plano resetou. Continue de onde parou. Em caso de dúvida sobre o estado, releia $PROG."
  else
    prompt=$(prompt_novo "$n")
  fi
  rm -f "$sinal"
  : >"$bruto"
  (cd "$RAIZ" && exec "$CLAUDE" "${args[@]}" <<<"$prompt" >>"$bruto" 2>"$err" 9>&-) &
  local pid=$!
  SID="" PCT=0 RESET=""
  while read -r tipo resto; do
    case $tipo in
      sid) SID=$resto ;;
      modelo) [[ -z ${MARATONA_JANELA:-} && $resto == *"[1m]"* ]] && janela=1000000 ;;
      txt) echo "  $resto" ;;
      reset) RESET=$resto ;;
      fim) erro=${resto%% *} texto=${resto#* } ;;
      ctx)
        ((resto > 0)) || continue
        PCT=$((resto * 100 / janela))
        if ((PCT >= CORTE && !cortado)); then
          cortado=1
          log "contexto em ${PCT}%: interrompendo a sessão"
          interrompe "$pid"
        elif ((PCT >= LIMITE)) && [[ ! -e $sinal ]]; then
          log "contexto em ${PCT}%: pedindo para a sessão gravar o estado e encerrar"
          jq -cn --arg t "Contexto desta sessão em ${PCT}%. Não comece trabalho novo: grave em $PROG o estado exato (feito, em andamento, próximo passo) e encerre o turno agora; uma sessão nova continua a partir do arquivo. Se você é um subagente, termine logo e devolva um resumo curto." \
            '{hookSpecificOutput: {hookEventName: "PostToolUse", additionalContext: $t}}' >"$sinal"
        fi
        ;;
    esac
  done < <(tail --pid="$pid" -s 0.5 -n +1 -f "$bruto" 2>/dev/null 9>&- | jq -Rr --unbuffered "$FILTRO" 9>&-)
  wait "$pid"
  rc=$?
  texto="$texto $(tail -c 2000 "$err" 2>/dev/null)"
  if ((cortado)); then
    MOTIVO=contexto
  elif ((erro == 0 && rc == 0)); then
    [[ -e $sinal ]] && MOTIVO=contexto || MOTIVO=ok
  elif grep -qiE "$RE_LIMITE" <<<"$texto"; then
    MOTIVO=limite
    [[ -n $RESET ]] || RESET=$(reset_do_texto "$texto")
  else
    MOTIVO=erro
    log "sessão falhou (saída $rc): ${texto:0:300}"
  fi
}

principal() {
  command -v jq >/dev/null || { echo "jq não encontrado" >&2; exit 1; }
  [[ -x $CLAUDE ]] || CLAUDE=$(type -P claude) || { echo "binário do claude não encontrado" >&2; exit 1; }
  [[ -f $PROG ]] || { echo "não achei $PROG" >&2; exit 1; }
  mkdir -p "$LOGS"
  exec 9>"$LOGS/lock"
  flock -n 9 || { echo "já existe uma maratona rodando em $DIR" >&2; exit 1; }

  local i retoma="" falhas=0
  for ((i = 1; i <= MAX; i++)); do
    if acabou; then log "trabalho concluído"; exit 0; fi
    if grep -q '^MARATONA: PARAR' "$PROG"; then log "$(grep -m1 '^MARATONA: PARAR' "$PROG")"; exit 3; fi
    log "sessão $i/$MAX${retoma:+ (retomando $retoma)}"
    sessao "$i" "$retoma"
    retoma=""
    case $MOTIVO in
      ok | contexto) falhas=0 ;;
      limite)
        falhas=0
        aguarda_limite "$RESET"
        ((PCT < LIMITE)) && retoma=$SID
        ;;
      erro)
        ((++falhas >= 3)) && { log "três falhas seguidas, parando"; exit 4; }
        sleep "$PAUSA_ERRO"
        ;;
    esac
  done
  if acabou; then log "trabalho concluído"; exit 0; fi
  log "máximo de $MAX sessões atingido sem concluir"
  exit 2
}

self_test() {
  local d rc falhou=0
  d=$(mktemp -d)
  trap "rm -rf '$d'" EXIT
  confere() { if eval "$2"; then echo "ok   $1"; else echo "FALHOU $1"; falhou=1; fi; }

  cat >"$d/claude" <<'FAKE'
#!/usr/bin/env bash
d=$FAKE_DIR
n=$(($(cat "$d/n" 2>/dev/null || echo 0) + 1))
echo "$n" >"$d/n"
cat >"$d/prompt-$n"
echo "$n $*" >>"$d/chamadas"
hook=""
while (($#)); do
  [[ $1 == --settings ]] && hook=$(jq -r '.hooks.PostToolUse[0].hooks[0].command' <<<"$2")
  shift
done
uso() { echo '{"type":"assistant","parent_tool_use_id":'"${2:-null}"',"message":{"usage":{"input_tokens":10,"cache_read_input_tokens":'"$1"',"cache_creation_input_tokens":0,"output_tokens":5},"content":[{"type":"text","text":"trabalhando"}]}}'; }
echo "linha que não é json"
echo '{"type":"system","subtype":"init","session_id":"sid-'"$n"'","model":"fake"}'
case $n in
  1)
    uso 170000
    for _ in {1..50}; do
      bash -c "$hook" | jq -e '.hookSpecificOutput.additionalContext' >/dev/null 2>&1 && { echo hook-ok >>"$d/chamadas"; break; }
      sleep 0.1
    done
    echo '{"type":"result","subtype":"success","is_error":false,"result":"estado gravado"}'
    ;;
  2)
    uso 999999 '"toolu_subagente"'
    uso 20000
    [[ -z $(bash -c "$hook") ]] && echo subagente-ignorado >>"$d/chamadas"
    uso 190000
    trap "exit 143" TERM
    sleep 30 &
    wait $!
    echo nao-cortou >>"$d/chamadas"
    ;;
  3)
    uso 20000
    echo '{"type":"rate_limit_event","rate_limit_info":{"status":"rejected","resetsAt":'"$(($(date +%s) + 2))"',"rateLimitType":"five_hour"}}'
    echo '{"type":"result","subtype":"success","is_error":true,"result":"You'"'"'ve hit your session limit · resets 3pm"}'
    exit 1
    ;;
  *)
    sed -i 's/\[ \]/[x]/' "$FAKE_DIR/PROGRESSO.md"
    echo '{"type":"result","subtype":"success","is_error":false,"result":"fim"}'
    ;;
esac
FAKE
  chmod +x "$d/claude"
  roda() {
    printf '1. [x] feito\n2. [ ] falta\n' >"$d/PROGRESSO.md"
    rm -f "$d/n" "$d/chamadas"
    FAKE_DIR=$d MARATONA_DIR=$d MARATONA_CLAUDE=$d/claude MARATONA_MARGEM=0 MARATONA_ESPERA_MAX=20 \
      MARATONA_PAUSA_ERRO=0 MARATONA_JANELA=200000 MARATONA_MAX=$1 "${BASH_SOURCE[0]}" >"$d/saida" 2>&1
    rc=$?
  }

  roda 10
  cat "$d/saida"
  confere "termina com 0 quando o PROGRESSO fica completo" '((rc == 0))'
  confere "quatro sessões" '[[ $(cat "$d/n") == 4 ]]'
  confere "80%: o hook entrega o aviso e a sessão encerra sozinha" 'grep -q hook-ok "$d/chamadas"'
  confere "uso de subagente não conta como contexto" 'grep -q subagente-ignorado "$d/chamadas"'
  confere "corte: sessão acima do corte é interrompida" '! grep -q nao-cortou "$d/chamadas" && grep -q "interrompendo" "$d/saida"'
  confere "troca por contexto abre sessão nova, sem --resume" '! grep -E "^[23] " "$d/chamadas" | grep -q -- --resume'
  confere "sessão nova manda ler o PROGRESSO.md" 'grep -q "$d/PROGRESSO.md" "$d/prompt-2"'
  confere "limite: espera o reset informado (2s), não o teto" 'grep -qE "esperando [0-3]s" "$d/saida"'
  confere "limite: retoma a mesma sessão" 'grep -E "^4 " "$d/chamadas" | grep -q -- "--resume sid-3"'
  confere "horário no texto vira reset futuro" 'e=$(reset_do_texto "limit · resets 3:30pm (America/Sao_Paulo)") && ((e > $(date +%s) && e <= $(date +%s) + 86400))'
  confere "formato antigo com epoch" '[[ $(reset_do_texto "Claude AI usage limit reached|1765555555") == 1765555555 ]]'
  confere "texto sem horário não inventa reset" '! reset_do_texto "erro qualquer"'
  roda 1
  confere "limite de sessões devolve 2" '((rc == 2))'

  ((falhou)) && { echo "SELF-TEST FALHOU"; exit 1; }
  echo "SELF-TEST OK"
}

case ${1:-} in
  -h | --help) uso ;;
  --self-test) self_test ;;
  "") principal ;;
  *) uso >&2; exit 1 ;;
esac
