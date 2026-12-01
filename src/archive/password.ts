import * as zip from '@zip.js/zip.js';

const dialog = document.querySelector<HTMLDialogElement>('#archive-password-dialog')!;
const dialogLabel = dialog.querySelector('label')!;
const dialogInput = dialog.querySelector('input')!;

const showButton = dialog.querySelector('#show-password')!;
showButton.addEventListener('click', () => {
    if (dialogInput.type === 'password') {
        dialogInput.type = 'text';
        showButton.children[0].textContent = 'visibility_off';
    } else {
        dialogInput.type = 'password';
        showButton.children[0].textContent = 'visibility';
    }
    dialogInput.focus();
});

/**
 * Show a request for the archive password in a dialog.
 * Returns `undefined` if the user cancels or dismisses the dialog.
 */
async function showDialog(message: string): Promise<string | undefined> {
    return new Promise((resolve) => {
        dialogLabel.textContent = message;
        dialogInput.value = '';
        dialog.returnValue = '';
        dialog.showModal();
        const onClose = () => {
            const password = dialog.returnValue === 'confirm' ? dialogInput.value : undefined;
            resolve(password);
        };
        dialog.addEventListener('close', onClose, { once: true });
    });
}

function hasMessage(value: unknown): value is { message: unknown } {
    return typeof value === 'object' && value !== null && 'message' in value;
}

export async function checkPassword(entry: zip.FileEntry, password: string): Promise<boolean> {
    try {
        await entry.getData(new zip.Writer(), { password, checkPasswordOnly: true });
        return true;
    } catch (error) {
        if (hasMessage(error) && error.message === zip.ERR_INVALID_PASSWORD) {
            return false;
        }
        throw error;
    }
}

const PASSWORD_MESSAGE = 'Enter archive password:';
const INVALID_PASSWORD_MESSAGE = 'Invalid password, try again:';

/**
 * Repeatedly request for the entry's password until it succeeds or the request is canceled.
 */
export async function requestPassword(entry: zip.FileEntry): Promise<string | undefined> {
    let message = PASSWORD_MESSAGE;
    while (true) {
        const password = await showDialog(message);
        if (!password) {
            return undefined;
        }
        if (await checkPassword(entry, password)) {
            return password;
        }
        message = INVALID_PASSWORD_MESSAGE;
    }
}
