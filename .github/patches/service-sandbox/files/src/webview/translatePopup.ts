// Added by ferdium-autobuild (see .github/patches/service-sandbox). Moved here from Ferdium's
// contextMenuBuilder.ts, which now runs in the main process and has no page to draw on.

const CONTAINER_ID = 'container-ferdium-translator';

export const showTranslatePopup = (text: string, isError: boolean): void => {
  document.querySelector(`#${CONTAINER_ID}`)?.remove();

  const style = document.createElement('style');
  // textContent, not innerHTML: innerHTML is a Trusted Types sink, so sites
  // sending `require-trusted-types-for 'script'` reject the assignment and the
  // translator popup renders unstyled.
  style.textContent = `
    .container-ferdium-translator {
      position: fixed;
      opacity: 0.9;
      z-index: 999999;
      ${
        isError
          ? 'background: rgb(255 37 37);'
          : 'background: rgb(131 131 131);'
      }
      border-radius: 8px;
      top: 5%;
      left: 50%;
      transform: translate(-50%, -5%);
      display: flex;
      flex-direction: row;
      -webkit-box-shadow: 0px 10px 13px -7px #000000, 5px 5px 13px 9px rgba(0,0,0,0);
      overflow: auto;
      max-height: 95%;
      max-width: 90%;
      width: max-content;
      height: max-content;
      -webkit-animation: scale-up-center 0.4s cubic-bezier(0.390, 0.575, 0.565, 1.000) both;
    }
    .container-ferdium-translator > p {
      color: white;
      margin: 10px;
      text-align: justify;
    }

    @-webkit-keyframes scale-up-center {
      0% {
        -webkit-transform: translate(-50%, -50%) scale(0.5);
      }
      100% {
        -webkit-transform: translate(-50%, -50%) scale(1);
      }
    }
  `;
  document.head.append(style);

  const para = document.createElement('p');
  para.append(document.createTextNode(text));

  const div = document.createElement('div');
  div.setAttribute('id', CONTAINER_ID);
  div.setAttribute('class', CONTAINER_ID);
  div.append(para);
  document.body.insertBefore(div, document.body.firstChild);

  document.addEventListener('click', event => {
    if (!div.contains(event.target as Node | null)) {
      div.remove();
    }
  });
};
